// Carries out an owner-approved cleanup list. Operator workstation only; never inside the App controller.
// Every item names an exact commit and is checked again just before it runs. Nothing is forced: an unsafe item is
// refused with a reason and the rest go on. A branch is kept under refs/archive before its name is removed.
import { execFileSync, spawnSync } from 'node:child_process';
import { closeSync, createReadStream, createWriteStream, existsSync, lstatSync, mkdtempSync, openSync, readFileSync, readdirSync, readlinkSync, readSync, rmSync, statSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { digest, isSha } from './core.mjs';
import { FileLedger } from './ledger.mjs';

const KINDS = ['delete-merged-branch', 'delete-remote-branch', 'remove-worktree'];
const PROTECTED = new Set(['main', 'origin/main']);
const BASE = 'refs/remotes/origin/main';
// Ignored files that a build or install makes again. Any other ignored file may be the only copy.
const REBUILDABLE = /(?:^|\/)(?:node_modules|\.next)\/?$|(?:^|\/)(?:next-env\.d\.ts|[^/]+\.tsbuildinfo)$/;
// GIT_DIR and its like would point these checks at another repository.
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))), LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' };
const options = { encoding: 'utf8', env, windowsHide: true, timeout: 600000, maxBuffer: 256 * 1024 * 1024 };
const git = (cwd, args, input) => execFileSync('git', ['-C', cwd, '-c', 'core.fsmonitor=false', ...args], { ...options, input, stdio: ['pipe', 'pipe', 'pipe'] });
const ok = (cwd, args) => spawnSync('git', ['-C', cwd, ...args], options).status === 0;
const lines = text => text.split(/\r?\n/).filter(Boolean);
const same = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
const inside = (root, path) => { const r = relative(root, path); return r !== '' && r !== '..' && !/^\.\.[\\/]/.test(r) && !isAbsolute(r); };

/** Every object in a complete, undamaged backup bundle. The bundle's own data is read, so nothing is assumed about how it was made. */
async function backedUp(cwd, bundle) {
  const fail = () => { throw Error('backup-unverified'); };
  if (!bundle || !existsSync(bundle)) fail();
  const verified = spawnSync('git', ['-C', cwd, 'bundle', 'verify', resolve(bundle)], options);
  if (verified.status !== 0 || !/complete history/.test(verified.stdout + verified.stderr)) fail();
  const head = Buffer.alloc(Math.min(statSync(bundle).size, 8 * 1024 * 1024)), fd = openSync(bundle, 'r');
  try { readSync(fd, head, 0, head.length, 0); } finally { closeSync(fd); }
  const start = head.indexOf('\n\n') + 2;
  if (start < 2 || head.toString('latin1', start, start + 4) !== 'PACK') fail();
  const dir = mkdtempSync(join(tmpdir(), 'mergeops-backup-')), pack = join(dir, 'backup.pack'), index = join(dir, 'backup.idx');
  try {
    await pipeline(createReadStream(bundle, { start }), createWriteStream(pack));
    // index-pack reads every object and checks the pack's checksum.
    if (spawnSync('git', ['-C', cwd, 'index-pack', '--threads=2', '-o', index, pack], options).status !== 0) fail();
    return new Set(lines(git(cwd, ['show-index'], readFileSync(index))).map(l => l.split(' ')[1]));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
/** Commits in a reflog that still exist but are not in the backup. Removing the branch or worktree also removes its reflog. */
function droppedCommits(cwd, ref, saved) {
  const log = resolve(cwd, git(cwd, ['rev-parse', '--git-path', `logs/${ref}`]).trim());
  if (!existsSync(log)) return [];
  const named = new Set(lines(readFileSync(log, 'utf8')).flatMap(l => l.split(' ', 2)).filter(sha => isSha(sha) && !/^0+$/.test(sha) && !saved.has(sha)));
  return named.size ? lines(git(cwd, ['cat-file', '--batch-check'], [...named].join('\n') + '\n')).filter(l => !l.endsWith(' missing')) : [];
}
function worktrees(cwd) {
  return git(cwd, ['worktree', 'list', '--porcelain']).split(/\r?\n\r?\n/).filter(b => b.trim()).map((block, i) => {
    const row = Object.fromEntries(lines(block).map(l => [l.split(' ')[0], l.slice(l.indexOf(' ') + 1)]));
    return { path: row.worktree, head: row.HEAD, branch: row.branch, locked: 'locked' in row, prunable: 'prunable' in row, primary: i === 0 };
  });
}
/** Links and separate repositories below the folder. Links are never followed: deleting through one could empty a shared folder. */
function strays(root, dir = root, found = { links: [], repositories: [] }) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name), name = p => relative(root, p).replace(/\\/g, '/');
    if (entry.name.toLowerCase() === '.git') { if (dir !== root) found.repositories.push(name(dir)); }
    else if (entry.isSymbolicLink()) found.links.push(name(path));
    else if (entry.isDirectory()) strays(root, path, found);
  }
  return found;
}
/** The name of another worktree that takes its packages from this folder, or from anything in it. */
function borrower(cwd, target) {
  for (const w of worktrees(cwd)) {
    if (same(w.path, target) || !existsSync(w.path)) continue;
    const packages = git(w.path, ['ls-files', '-z', '--', 'package.json', '*/package.json']).split('\0').filter(Boolean).map(file => join(w.path, dirname(file), 'node_modules'));
    const links = [...readdirSync(w.path).map(name => join(w.path, name)), ...packages].filter(path => lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink());
    if (links.some(path => { const to = resolve(dirname(path), readlinkSync(path)); return same(to, target) || inside(resolve(target), to); })) return basename(w.path);
  }
  return null;
}
const isModulesLink = path => basename(path) === 'node_modules';
function worktreeProblem(cwd, item) {
  const w = worktrees(cwd).find(x => same(x.path, item.target));
  if (!w) return 'missing';
  if (w.primary) return 'primary-checkout';
  if (w.prunable || !existsSync(w.path)) return 'missing';
  if (same(w.path, git(cwd, ['rev-parse', '--show-toplevel']).trim()) || same(w.path, process.cwd()) || inside(resolve(w.path), process.cwd())) return 'running-from-here';
  if (w.locked) return 'locked';
  if (w.head !== item.sha) return 'changed-since-approval';
  const state = git(w.path, ['rev-parse', '--absolute-git-dir']).trim();
  if (['rebase-merge', 'rebase-apply', 'MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'BISECT_LOG'].some(f => existsSync(join(state, f)))) return 'operation-in-progress';
  if (git(w.path, ['for-each-ref', '--count=1', 'refs/worktree', 'refs/bisect', 'refs/rewritten']).trim()) return 'worktree-refs';
  // Files marked assume-unchanged or skip-worktree can hold edits that status does not show.
  if (lines(git(w.path, ['ls-files', '-v'])).some(l => /^[a-zS]/.test(l))) return 'hidden-files';
  const status = git(w.path, ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all', '--ignored=matching']).split('\0').filter(Boolean);
  if (status.some(l => !l.startsWith('!! '))) return 'unsaved-files';
  // A node_modules that is itself a link holds nothing of its own; `act` takes the link off first.
  const found = strays(w.path), link = found.links.find(path => !isModulesLink(path));
  if (link) return `linked-folder:${link}`;
  if (found.repositories.length) return `nested-repository:${found.repositories[0]}`;
  const kept = status.map(l => l.slice(3)).find(p => !REBUILDABLE.test(p));
  if (kept) return `ignored-files:${kept}`;
  // Read again here: a link can be made after the list was approved.
  const used = borrower(cwd, w.path);
  if (used) return `used-by:${used}`;
  if (!git(cwd, ['for-each-ref', '--count=1', `--contains=${item.sha}`, '--format=%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags', 'refs/archive']).trim()) return 'commits-only-here';
  return null;
}
/** Branches in use, in lower case: checked out in a worktree, or waiting for its rebase or bisect to finish. */
function branchesInUse(cwd) {
  const common = resolve(cwd, git(cwd, ['rev-parse', '--git-common-dir']).trim()), linked = join(common, 'worktrees');
  const states = [common, ...(existsSync(linked) ? readdirSync(linked).map(name => join(linked, name)) : [])];
  const rebasing = states.flatMap(dir => ['rebase-merge', 'rebase-apply'].map(kind => join(dir, kind, 'head-name'))).filter(existsSync).map(file => readFileSync(file, 'utf8').trim());
  const bisecting = states.map(dir => join(dir, 'BISECT_START')).filter(existsSync).map(file => `refs/heads/${readFileSync(file, 'utf8').trim()}`);
  return new Set([...worktrees(cwd).map(w => w.branch), ...rebasing, ...bisecting].filter(Boolean).map(ref => ref.toLowerCase()));
}
/** One address for reading and deleting, and it is the repository whose pull requests were read. */
function remoteIs(cwd, repository) {
  const read = lines(git(cwd, ['remote', 'get-url', '--all', 'origin'])), push = lines(git(cwd, ['remote', 'get-url', '--push', '--all', 'origin']));
  const name = read[0]?.replace(/^(?:https:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])/, '').replace(/\.git$/, '');
  return Boolean(repository) && read.length === 1 && push.length === 1 && read[0] === push[0] && (read[0] === repository || (name !== read[0].replace(/\.git$/, '') && name === repository));
}
function branchProblem(cwd, item, openPrs, repository) {
  const remote = item.kind === 'delete-remote-branch', name = remote ? item.target.replace(/^origin\//, '') : item.target;
  // Windows finds refs/heads/main when asked for "Main", so protected names are compared without letter case.
  if (PROTECTED.has(item.target.toLowerCase()) || name.toLowerCase() === 'main') return 'protected';
  if (remote && !item.target.startsWith('origin/')) return 'not-an-origin-branch';
  const full = `${remote ? 'refs/remotes/' : 'refs/heads/'}${item.target}`;
  // The name must exist exactly as written.
  const row = lines(git(cwd, ['for-each-ref', '--format=%(refname)%09%(objectname)%09%(symref)', remote ? 'refs/remotes/origin' : 'refs/heads'])).map(l => l.split('\t')).find(([ref]) => ref === full);
  if (!row) return 'missing';
  if (row[2]) return 'symbolic-branch';
  if (row[1] !== item.sha) return 'changed-since-approval';
  if (!ok(cwd, ['merge-base', '--is-ancestor', item.sha, BASE])) return 'not-in-main';
  if (!remote) return branchesInUse(cwd).has(full.toLowerCase()) ? 'checked-out' : null;
  if (!remoteIs(cwd, repository)) return 'remote-address';
  if (!Array.isArray(openPrs)) return 'open-pull-requests-unknown';
  if (openPrs.some(p => p.head.ref === name || p.base.ref === name)) return 'open-pull-request';
  // The remote itself decides, not what this computer last fetched.
  const live = lines(git(cwd, ['ls-remote', 'origin', `refs/heads/${name}`])).map(l => l.split('\t')).find(([, ref]) => ref === `refs/heads/${name}`);
  return !live ? 'missing' : live[0] !== item.sha ? 'changed-since-approval' : null;
}
function act(cwd, item, day) {
  if (item.kind === 'remove-worktree') {
    for (const path of strays(item.target).links.filter(isModulesLink)) unlinkSync(join(item.target, path));
    if (strays(item.target).links.length) return 'linked-folder';
    git(cwd, ['worktree', 'remove', resolve(item.target)]);
    return existsSync(item.target) ? 'folder-still-there' : null;
  }
  const archive = `refs/archive/${day}/${item.target}`;
  const kept = spawnSync('git', ['-C', cwd, 'rev-parse', '--verify', '-q', archive], options);
  if (kept.status === 0 ? kept.stdout.trim() !== item.sha : !ok(cwd, ['update-ref', archive, item.sha, '0'.repeat(40)])) return 'archive-failed';
  if (item.kind === 'delete-merged-branch') git(cwd, ['update-ref', '--no-deref', '-d', `refs/heads/${item.target}`, item.sha]);
  else {
    // The remote deletes the approved commit or nothing: a push that arrived after the check stays.
    const ref = `refs/heads/${item.target.replace(/^origin\//, '')}`;
    git(cwd, ['push', '-q', `--force-with-lease=${ref}:${item.sha}`, 'origin', `:${ref}`]);
  }
  return null;
}

/** The items of a hygiene report that could be cleaned, each with its exact commit. Not an approval: the owner's name and date are left empty. */
export function cleanupList(hygiene) {
  const shas = new Map([...hygiene.branches.map(b => [b.ref, b.sha]), ...hygiene.worktrees.map(w => [w.path, w.head])]);
  return { approvedBy: null, approvedAt: null, items: hygiene.proposals.filter(p => KINDS.includes(p.kind)).map(p => ({ kind: p.kind, target: p.target, sha: shas.get(p.target) })) };
}

export async function cleanup({ cwd, approval, backup, ledgerPath, openPrs, repository, now = new Date().toISOString(), execute = false }) {
  if (!approval?.approvedBy || !Number.isFinite(Date.parse(approval.approvedAt)) || !Array.isArray(approval.items)) throw Error('approval-incomplete');
  for (const item of approval.items) if (!KINDS.includes(item?.kind) || !isSha(item.sha) || typeof item.target !== 'string' || !item.target || item.target.startsWith('-')) throw Error('approval-item');
  const saved = await backedUp(cwd, backup), ledger = new FileLedger(ledgerPath), run = digest([approval, now]), day = now.slice(0, 10).replaceAll('-', '');
  // Read last, so the list is as fresh as it can be.
  const prs = typeof openPrs === 'function' ? await openPrs() : openPrs, results = [];
  for (const item of approval.items) {
    const note = (type, reason) => ledger.transact({ id: `cleanup:${run}:${digest(item)}:${type}`, type: `cleanup-${type}`, at: new Date().toISOString(), details: { ...item, approvedBy: approval.approvedBy, approvedAt: approval.approvedAt, backup: basename(backup), reason } });
    let done = false, reason;
    try {
      reason = item.kind === 'remove-worktree' ? worktreeProblem(cwd, item) : branchProblem(cwd, item, prs, repository);
      reason ??= saved.has(item.sha) ? null : 'not-in-backup';
      reason ??= droppedCommits(...(item.kind === 'remove-worktree' ? [item.target, 'HEAD'] : [cwd, `refs/${item.kind === 'delete-remote-branch' ? 'remotes' : 'heads'}/${item.target}`]), saved).length ? 'dropped-commits-not-in-backup' : null;
      if (!reason && execute !== true) reason = 'would-do';
      if (!reason) { await note('intent'); reason = act(cwd, item, day); done = !reason; }
    } catch (error) { reason = `failed:${String(error.stderr || error.message).trim().split('\n').at(-1).slice(0, 200)}`; }
    reason ??= 'done';
    if (execute === true) await note('result', reason);
    results.push({ ...item, done, reason });
  }
  return { execute: execute === true, results };
}

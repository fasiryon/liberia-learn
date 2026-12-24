// Carries out an owner-approved cleanup list. Operator workstation only; never inside the App controller.
// Every item names an exact commit and is checked again just before it runs. Nothing is forced: an unsafe item is
// refused with a reason and the rest go on. A branch is kept under refs/archive before its name is removed.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, openSync, readdirSync, readSync, realpathSync, statSync, unlinkSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { digest, isSha } from './core.mjs';
import { FileLedger } from './ledger.mjs';

const KINDS = ['delete-merged-branch', 'delete-remote-branch', 'remove-worktree'];
const PROTECTED = new Set(['main', 'origin/main']);
const BASE = 'refs/remotes/origin/main';
// Ignored files that a build or install makes again. Any other ignored file may be the only copy.
const REBUILDABLE = /(?:^|\/)(?:node_modules|\.next)\/?$|(?:^|\/)(?:next-env\.d\.ts|[^/]+\.tsbuildinfo)$/;
const env = { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' };
const options = { encoding: 'utf8', env, windowsHide: true, timeout: 600000, maxBuffer: 256 * 1024 * 1024 };
const git = (cwd, args, input) => execFileSync('git', ['-C', cwd, '-c', 'core.fsmonitor=false', ...args], { ...options, input, stdio: ['pipe', 'pipe', 'pipe'] });
const ok = (cwd, args) => spawnSync('git', ['-C', cwd, ...args], options).status === 0;
const lines = text => text.split(/\r?\n/).filter(Boolean);
const same = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();
const inside = (root, path) => { const r = relative(root, path); return r !== '' && r !== '..' && !/^\.\.[\\/]/.test(r) && !isAbsolute(r); };

/** The commits a complete, undamaged backup bundle holds. `git bundle verify` does not check the packed data, so its checksum is checked here. */
async function backedUp(cwd, bundle) {
  const fail = () => { throw Error('backup-unverified'); };
  if (!bundle || !existsSync(bundle)) fail();
  const verified = spawnSync('git', ['-C', cwd, 'bundle', 'verify', resolve(bundle)], options);
  if (verified.status !== 0 || !/complete history/.test(verified.stdout + verified.stderr)) fail();
  const size = statSync(bundle).size, head = Buffer.alloc(Math.min(size, 8 * 1024 * 1024)), fd = openSync(bundle, 'r');
  let tail = Buffer.alloc(20);
  try { readSync(fd, head, 0, head.length, 0); readSync(fd, tail, 0, 20, size - 20); } finally { closeSync(fd); }
  const start = head.indexOf('\n\n') + 2;
  if (start < 2 || head.toString('latin1', start, start + 4) !== 'PACK') fail();
  const hash = createHash('sha1');
  for await (const chunk of createReadStream(bundle, { start, end: size - 21 })) hash.update(chunk);
  if (!hash.digest().equals(tail)) fail();
  const heads = lines(git(cwd, ['bundle', 'list-heads', resolve(bundle)])).map(l => l.split(' ')[0]);
  return new Set(lines(git(cwd, ['rev-list', '--ignore-missing', '--stdin'], heads.join('\n') + '\n')));
}
function worktrees(cwd) {
  return git(cwd, ['worktree', 'list', '--porcelain']).split(/\r?\n\r?\n/).filter(b => b.trim()).map((block, i) => {
    const row = Object.fromEntries(lines(block).map(l => [l.split(' ')[0], l.slice(l.indexOf(' ') + 1)]));
    return { path: row.worktree, head: row.HEAD, branch: row.branch, locked: 'locked' in row, prunable: 'prunable' in row, primary: i === 0 };
  });
}
/** Links that lead out of the folder, not followed. Deleting through one could empty a folder that others use. */
function linksOut(root, dir = root, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      let target = null;
      try { target = realpathSync(path); } catch { /* a dead link: its target is unknown */ }
      if (!target || !inside(realpathSync(root), target)) found.push(relative(root, path).replace(/\\/g, '/'));
    } else if (entry.isDirectory()) linksOut(root, path, found);
  }
  return found;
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
  // Files marked assume-unchanged or skip-worktree can hold edits that status does not show.
  if (lines(git(w.path, ['ls-files', '-v'])).some(l => /^[a-zS]/.test(l))) return 'hidden-files';
  const status = git(w.path, ['--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=all', '--ignored=matching']).split('\0').filter(Boolean);
  if (status.some(l => !l.startsWith('!! '))) return 'unsaved-files';
  // A node_modules that is itself a link holds nothing of its own; `act` takes the link off first.
  const link = linksOut(w.path).find(path => !isModulesLink(path));
  if (link) return `linked-folder:${link}`;
  const kept = status.map(l => l.slice(3)).find(p => !REBUILDABLE.test(p));
  if (kept) return `ignored-files:${kept}`;
  if (!git(cwd, ['for-each-ref', '--count=1', `--contains=${item.sha}`, '--format=%(refname)', 'refs/heads', 'refs/remotes', 'refs/tags', 'refs/archive']).trim()) return 'commits-only-here';
  return null;
}
function branchProblem(cwd, item, openPrs) {
  const remote = item.kind === 'delete-remote-branch', name = remote ? item.target.replace(/^origin\//, '') : item.target;
  if (PROTECTED.has(item.target) || name === 'main') return 'protected';
  if (remote && !item.target.startsWith('origin/')) return 'not-an-origin-branch';
  const read = spawnSync('git', ['-C', cwd, 'rev-parse', '--verify', '-q', `${remote ? 'refs/remotes/' : 'refs/heads/'}${item.target}`], options);
  if (read.status !== 0) return 'missing';
  if (read.stdout.trim() !== item.sha) return 'changed-since-approval';
  if (!ok(cwd, ['merge-base', '--is-ancestor', item.sha, BASE])) return 'not-in-main';
  if (!remote) return worktrees(cwd).some(w => w.branch === `refs/heads/${name}`) ? 'checked-out' : null;
  if (!Array.isArray(openPrs)) return 'open-pull-requests-unknown';
  if (openPrs.some(p => p.head.ref === name || p.base.ref === name)) return 'open-pull-request';
  // The remote itself decides, not what this computer last fetched.
  const live = lines(git(cwd, ['ls-remote', 'origin', `refs/heads/${name}`])).map(l => l.split('\t')).find(([, ref]) => ref === `refs/heads/${name}`);
  return !live ? 'missing' : live[0] !== item.sha ? 'changed-since-approval' : null;
}
function act(cwd, item, day) {
  if (item.kind === 'remove-worktree') {
    for (const path of linksOut(item.target).filter(isModulesLink)) unlinkSync(join(item.target, path));
    if (linksOut(item.target).length) return 'linked-folder';
    git(cwd, ['worktree', 'remove', resolve(item.target)]);
    return existsSync(item.target) ? 'folder-still-there' : null;
  }
  const archive = `refs/archive/${day}/${item.target}`;
  const kept = spawnSync('git', ['-C', cwd, 'rev-parse', '--verify', '-q', archive], options);
  if (kept.status === 0 ? kept.stdout.trim() !== item.sha : !ok(cwd, ['update-ref', archive, item.sha, '0'.repeat(40)])) return 'archive-failed';
  if (item.kind === 'delete-merged-branch') git(cwd, ['update-ref', '-d', `refs/heads/${item.target}`, item.sha]);
  else git(cwd, ['push', '-q', 'origin', `:refs/heads/${item.target.replace(/^origin\//, '')}`]);
  return null;
}

/** The items of a hygiene report that could be cleaned, each with its exact commit. Not an approval: the owner's name and date are left empty. */
export function cleanupList(hygiene) {
  const shas = new Map([...hygiene.branches.map(b => [b.ref, b.sha]), ...hygiene.worktrees.map(w => [w.path, w.head])]);
  return { approvedBy: null, approvedAt: null, items: hygiene.proposals.filter(p => KINDS.includes(p.kind)).map(p => ({ kind: p.kind, target: p.target, sha: shas.get(p.target) })) };
}

export async function cleanup({ cwd, approval, backup, ledgerPath, openPrs, now = new Date().toISOString(), execute = false }) {
  if (!approval?.approvedBy || !Number.isFinite(Date.parse(approval.approvedAt)) || !Array.isArray(approval.items)) throw Error('approval-incomplete');
  for (const item of approval.items) if (!KINDS.includes(item?.kind) || !isSha(item.sha) || typeof item.target !== 'string' || !item.target || item.target.startsWith('-')) throw Error('approval-item');
  const saved = await backedUp(cwd, backup), ledger = new FileLedger(ledgerPath), run = digest([approval, now]), day = now.slice(0, 10).replaceAll('-', '');
  const results = [];
  for (const item of approval.items) {
    const note = (type, reason) => ledger.transact({ id: `cleanup:${run}:${digest(item)}:${type}`, type: `cleanup-${type}`, at: new Date().toISOString(), details: { ...item, approvedBy: approval.approvedBy, approvedAt: approval.approvedAt, backup: basename(backup), reason } });
    let done = false, reason;
    try {
      reason = item.kind === 'remove-worktree' ? worktreeProblem(cwd, item) : branchProblem(cwd, item, openPrs);
      reason ??= saved.has(item.sha) ? null : 'not-in-backup';
      if (!reason && execute !== true) reason = 'would-do';
      if (!reason) { await note('intent'); reason = act(cwd, item, day); done = !reason; }
    } catch (error) { reason = `failed:${String(error.stderr || error.message).trim().split('\n').at(-1).slice(0, 200)}`; }
    reason ??= 'done';
    if (execute === true) await note('result', reason);
    results.push({ ...item, done, reason });
  }
  return { execute: execute === true, results };
}

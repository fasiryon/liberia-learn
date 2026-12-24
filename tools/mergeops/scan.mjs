// Looks at every local branch and says what to do with it next: merge, review, fix, delete or decide.
// It only proposes. It never merges, deletes, checks out or publishes anything, and it needs no network.
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const git = async (cwd, args) => (await run('git', ['--no-optional-locks', '-C', cwd, '-c', 'core.fsmonitor=false', ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024, timeout: 60000 })).stdout;
const rows = text => text.split('\n').map(l => l.trimEnd()).filter(Boolean);
const DAY = 86400000;
async function pool(items, size, work) {
  const left = [...items.entries()], out = [];
  await Promise.all(Array.from({ length: size }, async () => { for (let next; (next = left.shift());) out[next[0]] = await work(next[1]); }));
  return out;
}

/** Reviews that name an exact commit. A pass counts only from somebody who did not write the change; any REVISE wins. */
export function verdicts(files, reviewers) {
  const found = new Map();
  for (const { file, text } of files) {
    const lines = text.split(/\r?\n/).map(l => l.trim()), by = file.split('-TO-')[0].toUpperCase();
    const authors = lines.filter(l => l.startsWith('AUTHOR: ')).flatMap(l => l.slice(8).split(',')).map(a => a.trim().toUpperCase()).filter(Boolean);
    for (const line of lines) {
      const [, word, sha] = line.match(/^VERDICT: (PASS|REVISE) ([0-9a-f]{40})$/) ?? [];
      if (!sha || !reviewers.includes(by) || (word === 'PASS' && (!authors.length || authors.includes(by)))) continue;
      if (found.get(sha)?.word !== 'REVISE') found.set(sha, { word, by, file });
    }
  }
  return found;
}

/** What to do with one branch. `fit` is how it combines with the base: 'clean', 'conflict', 'unrelated' or 'nothing-new'. */
export function nextStep({ ahead, fit, inside, verdict, ageDays, staleDays }) {
  if (ahead === 0) return { step: 'delete', why: 'already in main' };
  if (fit === 'nothing-new') return { step: 'delete', why: 'main already has the same content' };
  if (inside) return { step: 'delete', why: `every commit is also in ${inside}` };
  if (fit === 'unrelated') return { step: 'decide', why: 'shares no history with main' };
  if (verdict?.word === 'REVISE') return { step: 'fix', why: `${verdict.by} asked for changes` };
  if (fit === 'conflict') return ageDays > staleDays ? { step: 'decide', why: `no longer fits main, untouched for ${ageDays} days` } : { step: 'fix', why: 'no longer fits main' };
  if (verdict) return { step: 'merge', why: `${verdict.by} passed this exact version` };
  return ageDays > staleDays ? { step: 'decide', why: `no review, untouched for ${ageDays} days` } : { step: 'review', why: 'fits main, nobody has passed this version' };
}

export async function scan({ cwd, base = 'origin/main', reviewFiles = [], reviewers, previous = null, now = Date.now(), staleDays = 14 }) {
  const baseSha = (await git(cwd, ['rev-parse', `${base}^{commit}`])).trim(), baseTree = (await git(cwd, ['rev-parse', `${base}^{tree}`])).trim();
  const heads = rows(await git(cwd, ['for-each-ref', `--format=%(refname:lstrip=2)%09%(objectname)%09%(committerdate:unix)%09%(ahead-behind:${baseSha})`, 'refs/heads']))
    .map(l => l.split('\t')).map(([name, sha, date, counts]) => ({ name, sha, ageDays: Math.floor((now / 1000 - Number(date)) * 1000 / DAY), ahead: Number(counts.split(' ')[0]) }))
    .filter(b => b.name !== base.replace(/^[^/]+\//, ''));
  const worktrees = (await git(cwd, ['worktree', 'list', '--porcelain'])).split(/\r?\n\r?\n/).map(block => ({ path: block.match(/^worktree (.+)$/m)?.[1], branch: block.match(/^branch refs\/heads\/(.+)$/m)?.[1] })).filter(w => w.branch);
  const work = heads.filter(b => b.ahead > 0), shas = [...new Set(work.map(b => b.sha))];
  const cache = previous?.baseSha === baseSha ? previous.fits : {}, fits = {};
  await pool(shas, 4, async sha => {
    fits[sha] = cache[sha] ?? await git(cwd, ['merge-tree', '--write-tree', '--no-messages', baseSha, sha]).then(tree => tree.trim() === baseTree ? 'nothing-new' : 'clean', error => { if (error.code === 1) return 'conflict'; if (/unrelated histories/.test(error.stderr)) return 'unrelated'; throw error; });
  });
  // A branch is spare only when a branch that stays holds all of its commits.
  const stays = new Set(shas.length ? rows(await git(cwd, ['merge-base', '--independent', ...shas])) : []);
  const keeper = new Map(); for (const b of work) if (stays.has(b.sha) && fits[b.sha] !== 'nothing-new' && !keeper.has(b.sha)) keeper.set(b.sha, b.name);
  // One walk back through the unmerged commits instead of one git call for each branch.
  const parents = new Map(work.length ? rows(await git(cwd, ['rev-list', '--parents', '--branches', `^${baseSha}`])).map(l => l.split(' ')).map(([sha, ...up]) => [sha, up]) : []);
  const tips = new Set(shas), holder = new Map();
  for (const [start, name] of keeper) {
    const seen = new Set([start]), todo = [start];
    while (todo.length) { const sha = todo.pop(); if (tips.has(sha) && !holder.has(sha)) holder.set(sha, name); for (const up of parents.get(sha) ?? []) if (!seen.has(up)) { seen.add(up); todo.push(up); } }
  }
  const known = verdicts(reviewFiles, reviewers);
  const branches = await pool(heads, 6, async b => {
    let inside = null;
    if (b.ahead > 0 && keeper.get(b.sha) !== b.name && fits[b.sha] !== 'nothing-new') {
      inside = holder.get(b.sha) ?? null;
    }
    const next = nextStep({ ...b, fit: fits[b.sha], inside, verdict: known.get(b.sha), staleDays }), folder = worktrees.find(w => w.branch === b.name)?.path ?? null;
    let unsaved = null;
    if (next.step === 'delete' && folder) unsaved = await git(folder, ['status', '--porcelain', '--untracked-files=normal']).then(t => rows(t).length, () => -1);
    // Unsaved work belongs to somebody. It is looked at before anything goes.
    if (unsaved) return { ...b, folder, unsaved, step: 'decide', why: unsaved < 0 ? `${next.why}, but its folder cannot be read` : `${next.why}, but its folder has ${unsaved} unsaved file(s)` };
    return { ...b, folder, unsaved, ...next };
  });
  const before = new Map((previous?.branches ?? []).map(b => [b.name, b])), after = new Set(branches.map(b => b.name));
  const changes = previous ? [
    ...branches.flatMap(b => { const old = before.get(b.name); return !old ? [`new: ${b.name} (${b.step})`] : old.step !== b.step ? [`${b.name}: ${old.step} -> ${b.step}`] : old.sha !== b.sha ? [`${b.name}: new commits (${b.step})`] : []; }),
    ...[...before.keys()].filter(name => !after.has(name)).map(name => `gone: ${name}`),
  ] : ['first scan'];
  return { version: 1, at: new Date(now).toISOString(), base, baseSha, fits, branches, changes };
}

const TITLES = { merge: 'Ready to merge (reviewed, fits main; full tests and the owner\'s yes still needed)', review: 'Needs a review', fix: 'Needs work', delete: 'Can be deleted (owner\'s yes needed)', decide: 'Needs a decision' };
export const tally = result => Object.fromEntries(Object.keys(TITLES).map(step => [step, result.branches.filter(b => b.step === step).length]));
export function page(result) {
  const cell = text => String(text).replace(/\|/g, '\\|');
  return [`# Branch scan ${result.at}`, '', `Main: ${result.baseSha}. Nothing was changed.`, '', '## Since the last scan', '', ...(result.changes.length ? result.changes.map(c => `- ${c}`) : ['- nothing']),
    ...Object.entries(TITLES).flatMap(([step, title]) => { const list = result.branches.filter(b => b.step === step).sort((a, b) => a.ageDays - b.ageDays);
      return ['', `## ${title}: ${list.length}`, '', ...(list.length ? ['| Branch | Commit | Days old | Why |', '|---|---|---|---|', ...list.map(b => `| ${cell(b.name)} | ${b.sha.slice(0, 8)} | ${b.ageDays} | ${cell(b.why)} |`)] : ['None.'])]; }), ''].join('\n');
}

/** Reads the last scan, scans again, and writes the page and the record for the next one. */
export async function scanTo({ cwd, dir, mailbox, reviewers, staleDays }) {
  mkdirSync(dir, { recursive: true });
  const record = join(dir, 'scan.json'), previous = existsSync(record) ? JSON.parse(readFileSync(record, 'utf8')) : null;
  const reviewFiles = readdirSync(mailbox).filter(f => /-TO-.*\.md$/i.test(f)).map(file => ({ file, text: readFileSync(join(mailbox, file), 'utf8') }));
  const result = await scan({ cwd, reviewFiles, reviewers, previous, staleDays });
  writeFileSync(record, JSON.stringify(result)); writeFileSync(join(dir, 'scan.md'), page(result));
  return result;
}

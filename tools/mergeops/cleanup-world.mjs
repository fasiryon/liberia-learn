// Shared by the cleanup tests: a throwaway repository with a remote, a merged branch, an unmerged branch and a backup.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup } from './cleanup.mjs';

const NOW = '2026-12-24T03:00:00.000Z';
const run = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const commitIn = (cwd, name) => { writeFileSync(join(cwd, `${name}.txt`), name); run(cwd, 'add', '.'); run(cwd, 'commit', '-q', '-m', name); return run(cwd, 'rev-parse', 'HEAD'); };
let template;
/** One repository with a remote and a backup, built once and copied for each test. */
function build() {
  const root = mkdtempSync(join(tmpdir(), 'mergeops-cleanup-')), repo = join(root, 'repo'), remote = join(root, 'remote.git');
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]); execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  const g = (...args) => run(repo, ...args);
  const commit = name => commitIn(repo, name);
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n.env*\nlogs/\n'); commit('base'); g('remote', 'add', 'origin', '../remote.git');
  g('switch', '-q', '-c', 'done'); const done = commit('done'); g('switch', '-q', 'main'); g('merge', '-q', '--no-ff', '-m', 'merge done', 'done');
  g('switch', '-q', '-c', 'unique'); const unique = commit('unique'); g('switch', '-q', 'main');
  g('push', '-q', 'origin', 'main', 'done', 'unique'); g('fetch', '-q', 'origin');
  g('bundle', 'create', '-q', join(root, 'backup.bundle'), '--all');
  return { root, done, unique };
}
process.on('exit', () => { if (template) rmSync(template.root, { recursive: true, force: true }); });
export function world(t) {
  template ??= build();
  const { done, unique } = template, root = mkdtempSync(join(tmpdir(), 'mergeops-cleanup-')), repo = join(root, 'repo'), remote = join(root, 'remote.git');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync(template.root, root, { recursive: true });
  const g = (...args) => run(repo, ...args), commit = (name, cwd = repo) => commitIn(cwd, name);
  const bundle = join(root, 'backup.bundle'), backup = () => g('bundle', 'create', '-q', bundle, '--all');
  const go = (items, options = {}) => cleanup({ cwd: repo, approval: { approvedBy: 'owner', approvedAt: NOW, items }, backup: bundle, ledgerPath: join(root, 'cleanup.jsonl'), openPrs: [], repository: '../remote.git', now: NOW, execute: true, ...options });
  const tree = (name, ref) => { const path = join(root, name); g('worktree', 'add', '-q', '--detach', path, ref); return path; };
  return { root, repo, remote, g, run, commit, done, unique, bundle, backup, go, tree, ledger: () => readFileSync(join(root, 'cleanup.jsonl'), 'utf8') };
}
export const refs = (w, pattern) => w.g('for-each-ref', '--format=%(refname)', pattern).split('\n').filter(Boolean);
export const outcome = async promise => (await promise).results.map(r => [r.done, r.reason]);

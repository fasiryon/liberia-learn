import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanup } from './cleanup.mjs';

const NOW = '2026-12-24T03:00:00.000Z';
function world(t) {
  const root = mkdtempSync(join(tmpdir(), 'mergeops-cleanup-')), repo = join(root, 'repo'), remote = join(root, 'remote.git');
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const run = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remote]); execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  const g = (...args) => run(repo, ...args);
  const commit = (name, cwd = repo) => { writeFileSync(join(cwd, `${name}.txt`), name); run(cwd, 'add', '.'); run(cwd, 'commit', '-q', '-m', name); return run(cwd, 'rev-parse', 'HEAD'); };
  writeFileSync(join(repo, '.gitignore'), 'node_modules\n.env*\nlogs/\n'); commit('base'); g('remote', 'add', 'origin', remote);
  g('switch', '-q', '-c', 'done'); const done = commit('done'); g('switch', '-q', 'main'); g('merge', '-q', '--no-ff', '-m', 'merge done', 'done');
  g('switch', '-q', '-c', 'unique'); const unique = commit('unique'); g('switch', '-q', 'main');
  g('push', '-q', 'origin', 'main', 'done', 'unique'); g('fetch', '-q', 'origin');
  const bundle = join(root, 'backup.bundle'), backup = () => g('bundle', 'create', '-q', bundle, '--all');
  backup();
  const go = (items, options = {}) => cleanup({ cwd: repo, approval: { approvedBy: 'owner', approvedAt: NOW, items }, backup: bundle, ledgerPath: join(root, 'cleanup.jsonl'), openPrs: [], now: NOW, execute: true, ...options });
  const tree = (name, ref) => { const path = join(root, name); g('worktree', 'add', '-q', '--detach', path, ref); return path; };
  return { root, repo, remote, g, run, commit, done, unique, bundle, backup, go, tree, ledger: () => readFileSync(join(root, 'cleanup.jsonl'), 'utf8') };
}
const refs = (w, pattern) => w.g('for-each-ref', '--format=%(refname)', pattern).split('\n').filter(Boolean);
const outcome = async promise => (await promise).results.map(r => [r.done, r.reason]);

test('without execute it changes nothing and says what it would do', async t => {
  const w = world(t);
  assert.deepEqual(await outcome(w.go([{ kind: 'delete-merged-branch', target: 'done', sha: w.done }], { execute: false })), [[false, 'would-do']]);
  assert.equal(w.g('rev-parse', 'done'), w.done);
});
test('a merged local branch is archived, then its name is removed', async t => {
  const w = world(t);
  assert.deepEqual(await outcome(w.go([{ kind: 'delete-merged-branch', target: 'done', sha: w.done }])), [[true, 'done']]);
  assert.deepEqual(refs(w, 'refs/heads/done'), []); assert.equal(w.g('rev-parse', 'refs/archive/20261224/done'), w.done); assert.match(w.ledger(), /delete-merged-branch/);
});
test('work that is not in main is refused, locally and on the remote', async t => {
  const w = world(t);
  assert.deepEqual(await outcome(w.go([{ kind: 'delete-merged-branch', target: 'unique', sha: w.unique }, { kind: 'delete-remote-branch', target: 'origin/unique', sha: w.unique }])), [[false, 'not-in-main'], [false, 'not-in-main']]);
  assert.equal(w.g('rev-parse', 'unique'), w.unique); assert.match(w.g('ls-remote', 'origin', 'refs/heads/unique'), new RegExp(w.unique));
});
test('a branch that moved after approval is refused', async t => {
  const w = world(t); w.g('branch', '-f', 'done', 'main');
  assert.deepEqual(await outcome(w.go([{ kind: 'delete-merged-branch', target: 'done', sha: w.done }])), [[false, 'changed-since-approval']]);
});
test('main, a missing branch and a checked-out branch are refused', async t => {
  const w = world(t); w.g('worktree', 'add', '-q', join(w.root, 'busy'), 'done');
  const main = w.g('rev-parse', 'main');
  assert.deepEqual(await outcome(w.go([{ kind: 'delete-merged-branch', target: 'main', sha: main }, { kind: 'delete-remote-branch', target: 'origin/main', sha: main }, { kind: 'delete-merged-branch', target: 'gone', sha: w.done }, { kind: 'delete-merged-branch', target: 'done', sha: w.done }])),
    [[false, 'protected'], [false, 'protected'], [false, 'missing'], [false, 'checked-out']]);
});
test('a merged remote branch is removed, unless an open pull request uses it', async t => {
  const w = world(t), item = { kind: 'delete-remote-branch', target: 'origin/done', sha: w.done };
  assert.deepEqual(await outcome(w.go([item], { openPrs: [{ head: { ref: 'x' }, base: { ref: 'done' } }] })), [[false, 'open-pull-request']]);
  assert.deepEqual(await outcome(w.go([item], { openPrs: undefined })), [[false, 'open-pull-requests-unknown']]);
  assert.deepEqual(await outcome(w.go([item])), [[true, 'done']]);
  assert.equal(w.g('ls-remote', 'origin', 'refs/heads/done'), ''); assert.equal(w.g('rev-parse', 'refs/archive/20261224/origin/done'), w.done);
});
test('a remote branch that someone pushed to since the last fetch is refused', async t => {
  const w = world(t), other = join(w.root, 'other'); execFileSync('git', ['clone', '-q', w.remote, other], { stdio: 'ignore' });
  w.run(other, 'switch', '-q', 'done'); w.commit('late', other); w.run(other, 'push', '-q', 'origin', 'done');
  assert.deepEqual(await outcome(w.go([{ kind: 'delete-remote-branch', target: 'origin/done', sha: w.done }])), [[false, 'changed-since-approval']]);
});
test('a clean worktree goes; one with unsaved, untracked, private or other ignored files stays', async t => {
  const w = world(t), clean = w.tree('clean', 'done'), edited = w.tree('edited', 'done'), extra = w.tree('extra', 'done'), secret = w.tree('secret', 'done'), logs = w.tree('logs', 'done');
  mkdirSync(join(clean, 'node_modules')); writeFileSync(join(clean, 'node_modules', 'a.js'), '1');
  writeFileSync(join(edited, 'base.txt'), 'edited'); writeFileSync(join(extra, 'new.txt'), 'x'); writeFileSync(join(secret, '.env.local'), 'A=1'); mkdirSync(join(logs, 'logs')); writeFileSync(join(logs, 'logs', 'run.log'), 'evidence');
  const items = [clean, edited, extra, secret, logs].map(target => ({ kind: 'remove-worktree', target, sha: w.done }));
  assert.deepEqual(await outcome(w.go(items)), [[true, 'done'], [false, 'unsaved-files'], [false, 'unsaved-files'], [false, 'ignored-files:.env.local'], [false, 'ignored-files:logs/']]);
  assert.equal(existsSync(clean), false); for (const kept of [edited, extra, secret, logs]) assert.equal(existsSync(kept), true);
});
test('a worktree with a linked folder, or commits no branch holds, stays; so does the primary checkout', async t => {
  const w = world(t), linked = w.tree('linked', 'done'), lone = w.tree('lone', 'done'), shared = join(w.root, 'shared');
  mkdirSync(shared); writeFileSync(join(shared, 'keep.js'), '1'); symlinkSync(shared, join(linked, 'node_modules'), 'junction');
  const head = w.commit('lonely', lone); w.backup();
  assert.deepEqual(await outcome(w.go([{ kind: 'remove-worktree', target: linked, sha: w.done }, { kind: 'remove-worktree', target: lone, sha: head }, { kind: 'remove-worktree', target: w.repo, sha: w.g('rev-parse', 'HEAD') }])),
    [[false, 'linked-folder:node_modules'], [false, 'commits-only-here'], [false, 'primary-checkout']]);
  assert.equal(existsSync(join(shared, 'keep.js')), true);
});
test('no approval, no backup, or a backup without the commit: nothing runs', async t => {
  const w = world(t), item = { kind: 'delete-merged-branch', target: 'done', sha: w.done };
  await assert.rejects(w.go([item], { backup: join(w.root, 'none.bundle') }), /backup-unverified/);
  await assert.rejects(w.go([item], { approval: { items: [item] } }), /approval-incomplete/);
  await assert.rejects(w.go([{ ...item, sha: 'done' }]), /approval-item/); await assert.rejects(w.go([{ ...item, kind: 'reset' }]), /approval-item/);
  w.g('switch', '-q', 'done'); const later = w.commit('later'); w.g('switch', '-q', 'main'); w.g('merge', '-q', '--no-ff', '-m', 'm2', 'done'); w.g('push', '-q', 'origin', 'main'); w.g('fetch', '-q');
  assert.deepEqual(await outcome(w.go([{ ...item, sha: later }])), [[false, 'not-in-backup']]); assert.equal(w.g('rev-parse', 'done'), later);
});

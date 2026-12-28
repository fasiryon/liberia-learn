import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { outcome, world } from './cleanup-world.mjs';

test('a clean worktree goes; one with unsaved, untracked, private or other ignored files stays', async t => {
  const w = world(t), clean = w.tree('clean', 'done'), edited = w.tree('edited', 'done'), extra = w.tree('extra', 'done'), secret = w.tree('secret', 'done'), logs = w.tree('logs', 'done');
  mkdirSync(join(clean, 'node_modules')); writeFileSync(join(clean, 'node_modules', 'a.js'), '1');
  writeFileSync(join(edited, 'base.txt'), 'edited'); writeFileSync(join(extra, 'new.txt'), 'x'); writeFileSync(join(secret, '.env.local'), 'A=1'); mkdirSync(join(logs, 'logs')); writeFileSync(join(logs, 'logs', 'run.log'), 'evidence');
  const items = [clean, edited, extra, secret, logs].map(target => ({ kind: 'remove-worktree', target, sha: w.done }));
  assert.deepEqual(await outcome(w.go(items)), [[true, 'done'], [false, 'unsaved-files'], [false, 'unsaved-files'], [false, 'ignored-files:.env.local'], [false, 'ignored-files:logs/']]);
  assert.equal(existsSync(clean), false); for (const kept of [edited, extra, secret, logs]) assert.equal(existsSync(kept), true);
});
test('a node_modules link is taken off first, and the shared folder it led to is untouched', async t => {
  const w = world(t), linked = w.tree('linked', 'done'), shared = join(w.root, 'shared');
  mkdirSync(join(shared, 'pkg'), { recursive: true }); writeFileSync(join(shared, 'pkg', 'keep.js'), '1'); symlinkSync(shared, join(linked, 'node_modules'), 'junction');
  const item = { kind: 'remove-worktree', target: linked, sha: w.done };
  assert.deepEqual(await outcome(w.go([item], { execute: false })), [[false, 'would-do']]);
  assert.equal(existsSync(join(linked, 'node_modules', 'pkg', 'keep.js')), true);
  assert.deepEqual(await outcome(w.go([item])), [[true, 'done']]);
  assert.equal(existsSync(linked), false); assert.equal(existsSync(join(shared, 'pkg', 'keep.js')), true);
});
test('a worktree with any other link out, or commits no branch holds, stays; so does the primary checkout', async t => {
  const w = world(t), deep = w.tree('deep', 'done'), other = w.tree('other', 'done'), lone = w.tree('lone', 'done'), shared = join(w.root, 'shared');
  mkdirSync(shared); writeFileSync(join(shared, 'keep.js'), '1'); mkdirSync(join(deep, 'node_modules'));
  symlinkSync(shared, join(deep, 'node_modules', 'pkg'), 'junction'); symlinkSync(shared, join(other, 'logs'), 'junction');
  const head = w.commit('lonely', lone); w.backup();
  assert.deepEqual(await outcome(w.go([{ kind: 'remove-worktree', target: deep, sha: w.done }, { kind: 'remove-worktree', target: other, sha: w.done }, { kind: 'remove-worktree', target: lone, sha: head }, { kind: 'remove-worktree', target: w.repo, sha: w.g('rev-parse', 'HEAD') }])),
    [[false, 'linked-folder:node_modules/pkg'], [false, process.platform === 'win32' ? 'linked-folder:logs' : 'unsaved-files'], [false, 'commits-only-here'], [false, 'primary-checkout']]);
  assert.equal(existsSync(join(shared, 'keep.js')), true);
});
test('a worktree with hidden edits, a lock or a half-finished merge stays', async t => {
  const w = world(t), hidden = w.tree('hidden', 'done'), locked = w.tree('locked', 'done'), merging = w.tree('merging', 'main');
  w.run(hidden, 'update-index', '--assume-unchanged', 'base.txt'); writeFileSync(join(hidden, 'base.txt'), 'edited'); w.g('worktree', 'lock', locked);
  w.run(merging, 'merge', '-q', '--no-commit', '--no-ff', '-s', 'ours', 'unique');
  assert.deepEqual(await outcome(w.go([{ kind: 'remove-worktree', target: hidden, sha: w.done }, { kind: 'remove-worktree', target: locked, sha: w.done }, { kind: 'remove-worktree', target: merging, sha: w.g('rev-parse', 'main') }])),
    [[false, 'hidden-files'], [false, 'locked'], [false, 'operation-in-progress']]);
});

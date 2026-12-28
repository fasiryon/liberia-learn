import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cleanupList } from './cleanup.mjs';
import { outcome, refs, world } from './cleanup-world.mjs';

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
test('a damaged backup stops everything', async t => {
  const w = world(t), bytes = readFileSync(w.bundle); bytes[bytes.length - 40] ^= 255; writeFileSync(w.bundle, bytes);
  await assert.rejects(w.go([{ kind: 'delete-merged-branch', target: 'done', sha: w.done }]), /backup-unverified/);
  assert.equal(w.g('rev-parse', 'done'), w.done);
});
test('a list made from the report names commits but is not an approval', async t => {
  const list = cleanupList({ branches: [{ ref: 'done', sha: 'a'.repeat(40) }], worktrees: [{ path: '/w', head: 'b'.repeat(40) }],
    proposals: [{ kind: 'delete-merged-branch', target: 'done' }, { kind: 'remove-worktree', target: '/w' }, { kind: 'ask-owner', target: '#1' }] });
  assert.deepEqual(list, { approvedBy: null, approvedAt: null, items: [{ kind: 'delete-merged-branch', target: 'done', sha: 'a'.repeat(40) }, { kind: 'remove-worktree', target: '/w', sha: 'b'.repeat(40) }] });
  await assert.rejects(world(t).go([], { approval: list }), /approval-incomplete/);
});
test('no approval, no backup, or a backup without the commit: nothing runs', async t => {
  const w = world(t), item = { kind: 'delete-merged-branch', target: 'done', sha: w.done };
  await assert.rejects(w.go([item], { backup: join(w.root, 'none.bundle') }), /backup-unverified/);
  await assert.rejects(w.go([item], { approval: { items: [item] } }), /approval-incomplete/);
  await assert.rejects(w.go([{ ...item, sha: 'done' }]), /approval-item/); await assert.rejects(w.go([{ ...item, kind: 'reset' }]), /approval-item/);
  w.g('switch', '-q', 'done'); const later = w.commit('later'); w.g('switch', '-q', 'main'); w.g('merge', '-q', '--no-ff', '-m', 'm2', 'done'); w.g('push', '-q', 'origin', 'main'); w.g('fetch', '-q');
  assert.deepEqual(await outcome(w.go([{ ...item, sha: later }])), [[false, 'not-in-backup']]); assert.equal(w.g('rev-parse', 'done'), later);
});

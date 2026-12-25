import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { verifyCombination } from './merge.mjs';
import { put, world } from './merge-world.mjs';

test('it merges when every gate passes, and checks the result', async t => {
  const w = world(t); await w.verified(); const r = await w.go();
  assert.deepEqual(r.blocks, []); assert.equal(r.status, 'merged'); assert.equal(w.s.merged, 1);
});
test('a trial never merges', async t => {
  const w = world(t); await w.verified(); const r = await w.go({ execute: false });
  assert.equal(r.status, 'would-merge'); assert.equal(w.s.merged, 0);
});
test('two authors need a pass from each other', async t => {
  const w = world(t); await w.verified();
  w.verdict('T1-TO-COS-REVIEW.md', `AUTHOR: CoS, T1\nVERDICT: PASS ${w.head}\n`); w.verdict('COS-TO-T1-REVIEW.md', `AUTHOR: CoS, T1\nVERDICT: PASS ${w.head}\n`);
  assert.equal((await w.go()).status, 'merged');
});
test('an unanswered or failing question to GitHub is a refusal', async t => {
  const w = world(t); await w.verified(); Object.defineProperty(w.s, 'reviews', { get() { throw Error('502'); } });
  assert.deepEqual((await w.go()).blocks, ['gate-error:reviews']); assert.equal(w.s.merged, 0);
});
test('the full test run must be for exactly this combination, clean, passed, with the same list of checks', async t => {
  const w = world(t); assert.deepEqual((await w.go()).blocks, ['combination-not-tested']);
  await assert.rejects(verifyCombination({ cwd: w.cwd, worktree: w.cwd, head: w.head, policy: w.policy }), /wrong-combination/);
  const dir = w.combine(); put(dir, 'extra.txt', 'x'); await assert.rejects(verifyCombination({ cwd: w.cwd, worktree: dir, head: w.head, policy: w.policy }), /not-clean/); rmSync(join(dir, 'extra.txt'));
  const failing = { ...w.policy, merge: { ...w.policy.merge, checks: [[process.execPath, '-e', 'process.exit(1)']] } };
  assert.equal((await verifyCombination({ cwd: w.cwd, worktree: dir, head: w.head, policy: failing })).passed, false); assert.deepEqual((await w.go()).blocks, ['combination-not-tested']);
  assert.equal((await verifyCombination({ cwd: w.cwd, worktree: dir, head: w.head, policy: w.policy })).passed, true);
  assert.deepEqual((await w.go({ policy: failing })).blocks, ['combination-not-tested']);
  assert.equal((await w.go()).status, 'merged');
});
test('a later failed run cancels an earlier pass', async t => {
  const w = world(t), dir = w.combine(), again = flag => ({ ...w.policy, merge: { ...w.policy.merge, checks: [[process.execPath, '-e', `process.exit(require('fs').existsSync(${JSON.stringify(join(w.root, 'bad'))})?1:0)`]] } });
  const policy = again(); await verifyCombination({ cwd: w.cwd, worktree: dir, head: w.head, policy }); writeFileSync(join(w.root, 'bad'), ''); await verifyCombination({ cwd: w.cwd, worktree: dir, head: w.head, policy });
  assert.deepEqual((await w.go({ policy })).blocks, ['combination-not-tested']);
});
test('no key reaches the tests', async t => {
  const w = world(t); process.env.SOME_API_KEY = 'k'; t.after(() => { delete process.env.SOME_API_KEY; });
  const policy = { ...w.policy, merge: { ...w.policy.merge, checks: [[process.execPath, '-e', 'process.exit(process.env.SOME_API_KEY || !process.env.DATABASE_URL.includes("127.0.0.1:1/") ? 1 : 0)']] } };
  assert.equal((await verifyCombination({ cwd: w.cwd, worktree: w.combine(), head: w.head, policy })).passed, true);
});
test('something that changes during the last look stops the merge', async t => {
  const w = world(t); await w.verified(); let looks = 0; const pr = w.s.pr;
  Object.defineProperty(w.s, 'pr', { configurable: true, get: () => ++looks > 1 ? { ...pr, draft: true } : pr });
  const r = await w.go(); assert.equal(r.status, 'refused'); assert.equal(w.s.merged, 0);
  Object.defineProperty(w.s, 'pr', { value: pr, writable: true }); assert.equal((await w.go()).status, 'merged');
});
test('an unclear or unexpected merge stops every later merge until a person has looked', async t => {
  const w = world(t); await w.verified(); const original = w.s; Object.defineProperty(original, 'deployment', { get: () => original.merged ? 2 : 1 });
  const r = await w.go(); assert.equal(r.status, 'problem'); assert.match(r.problem, /deployment/);
  assert.ok((await w.go()).blocks.includes('earlier-merge-needs-a-person'));
});
test('a test cannot leave itself a pass for after a person has settled the halt', async t => {
  const w = world(t), dir = w.combine(), { resolveMerge } = await import('./merge.mjs'), { FileLedger } = await import('./ledger.mjs'), { digest } = await import('./core.mjs');
  const passed = await verifyCombination({ cwd: w.cwd, worktree: dir, head: w.head, policy: w.policy }); assert.equal((await w.go({ execute: false })).status, 'would-merge');
  await new FileLedger(join(w.cwd, '.git/mergeops/merge.jsonl')).transact({ id: 'forged', type: 'combination-tested', details: { ...passed, checks: digest(w.policy.merge.checks) } });
  await resolveMerge({ cwd: w.cwd, reason: 'looked' }); assert.deepEqual((await w.go({ execute: false })).blocks, ['combination-not-tested']);
});
test('a merge waits while the checks run, and a mark left by an ended program does not count', async t => {
  const w = world(t); await w.verified(); put(w.cwd, '.git/mergeops/BUSY', String(process.pid)); assert.deepEqual((await w.go()).blocks, ['checks-running']);
  put(w.cwd, '.git/mergeops/BUSY', '999999999'); assert.equal((await w.go()).status, 'merged');
});

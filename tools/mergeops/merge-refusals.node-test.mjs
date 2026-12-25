import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { put, world } from './merge-world.mjs';

const refusals = {
  'switched-off': w => { w.policy.merge.enabled = false; },
  'check:build': w => { w.s.checks[0].conclusion = 'skipped'; },
  'check:build ': w => { w.s.checks[0].app.id = 8; },
  'check:build  ': w => { w.s.checks.push({ ...w.s.checks[0], id: 2, status: 'in_progress', conclusion: null }); },
  'check:extra': w => { w.policy.requiredChecks.push({ name: 'extra', appId: 7 }); },
  'head-changed': w => { w.s.pr.head.sha = 'a'.repeat(40); },
  'not-an-open-pull-request': w => { w.s.pr.draft = true; },
  'other-repository-or-base': w => { w.s.pr.base.ref = 'other'; },
  'fetch-first': w => { w.s.main = 'b'.repeat(40); },
  'open-review-comments': w => { w.s.threads.open = 1; },
  'open-review-comments ': w => { w.s.threads.more = true; },
  'changes-requested': w => { w.s.reviews = [{ id: 1, user: { login: 'x' }, state: 'CHANGES_REQUESTED' }]; },
  'github-rules-changed': w => { w.s.rules[0].bypass_actors.push({ actor_id: 1 }); },
  'github-rules-changed ': w => { w.s.rules.pop(); },
  'no-independent-review': w => { w.verdict('T1-TO-COS-REVIEW.md', `AUTHOR: T1\nVERDICT: PASS ${w.head}\n`); },
  'no-independent-review ': w => { w.verdict('T1-TO-COS-REVIEW.md', `VERDICT: PASS ${w.head}\n`); },
  'no-independent-review  ': w => { w.verdict('T1-TO-COS-REVIEW.md', `AUTHOR: CoS\nVERDICT: PASS ${w.main}\n`); },
  'no-independent-review   ': w => { w.verdict('T1-TO-COS-REVIEW.md', `AUTHOR: CoS, T1\nVERDICT: PASS ${w.head}\n`); },
  'review-says-revise': w => { w.verdict('COS-TO-T1-X.md', `AUTHOR: T1\nVERDICT: REVISE ${w.head}\n`); },
  'tool-differs-from-main': w => { put(w.cwd, 'tools/mergeops/policy.json', '{"merge":{"enabled":true,"x":1}}'); },
};
// One repository for all of them: every refusal starts from the same change that would merge.
const w = world({ after }), clean = structuredClone(w.s), reviewed = readFileSync(join(w.mailbox, 'T1-TO-COS-REVIEW.md'), 'utf8'), tool = readFileSync(join(w.cwd, 'tools/mergeops/policy.json'), 'utf8'), policy = structuredClone(w.policy);
await w.verified();
beforeEach(() => {
  Object.assign(w.s, structuredClone(clean)); Object.assign(w.policy, structuredClone(policy)); w.verdict('T1-TO-COS-REVIEW.md', reviewed); rmSync(join(w.mailbox, 'COS-TO-T1-X.md'), { force: true }); put(w.cwd, 'tools/mergeops/policy.json', tool);
});
test('a base whose settings would deploy it is refused', t => {
  const open = world(t, dir => put(dir, 'vercel.json', '{}')); return open.go().then(r => { assert.ok(r.blocks.includes('merging-would-deploy')); assert.ok(r.blocks.includes('owner-decides')); });
});
test('the starting point would merge', async () => assert.equal((await w.go({ execute: false })).status, 'would-merge'));
for (const [reason, spoil] of Object.entries(refusals)) test(`refuses: ${reason}`, async () => {
  spoil(w); const r = await w.go();
  assert.deepEqual(r.blocks, [reason.trim()]); assert.equal(r.status, 'refused'); assert.equal(w.s.merged, 0);
});

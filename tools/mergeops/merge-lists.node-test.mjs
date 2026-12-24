// The running lists name every commit. They are nobody's review, but a REVISE written in one still counts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { world } from './merge-world.mjs';
const LIST = 'UNFINISHED-WORK-INDEX.md';
const outcome = async (t, file, text) => { const w = world(t); await w.verified(); w.verdict('T1-TO-COS-REVIEW.md', `AUTHOR: CoS\nVERDICT: PASS ${w.head}\n`); w.verdict(file, text(w.head)); return w.go({ execute: false }); };
for (const list of [LIST, 'COS-COMPLETION-LEDGER.md', 'COS-MASTER-WORKSTREAM-REGISTER.md'])
  test(`${list} may name the commit and speak of other verdicts`, async t => assert.notEqual((await outcome(t, list, h => `- some branch ${h}\n- T1's verdict on another branch is still to come\n- 1234567 REVISE\n`)).status, 'refused'));
test('a PASS written in a list is not a review', async t => { const w = world(t); await w.verified(); w.verdict('T1-TO-COS-REVIEW.md', 'not reviewed yet\n'); w.verdict(LIST, `AUTHOR: CoS\nVERDICT: PASS ${w.head}\n`); assert.equal((await w.go({ execute: false })).status, 'refused'); });
test('a REVISE in the unfinished-work list stops it', async t => assert.equal((await outcome(t, LIST, h => `VERDICT: REVISE ${h}\n`)).status, 'refused'));
test('a file with a similar name is not excused', async t => assert.equal((await outcome(t, `OLD-${LIST}`, h => `- some branch ${h}\n`)).status, 'refused'));

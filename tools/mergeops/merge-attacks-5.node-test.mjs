// T1's fifth round of attacks on the merge gate.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ownerReasons } from './merge.mjs';
import { put, run, world } from './merge-world.mjs';
const trial = w => w.go({ execute: false });
const judged = (t, change) => { const w = world(t); run(w.cwd, 'checkout', '-q', 'work'); change(w.cwd); return ownerReasons(w.cwd, w.main, run(w.cwd, 'rev-parse', 'HEAD')); };
const commit = (d, path, text) => { put(d, path, text); run(d, 'add', '-A'); run(d, 'commit', '-q', '-m', 'docs: x'); };
for (const author of ['T1 (Claude)', 'T1.', 'Claude (T1)', 'T1 and CoS', 'T1 & T2', 'the team'])
  test(`an author cannot pass their own work by writing the name as "${author}"`, async t => { const w = world(t); await w.verified(); w.verdict('T1-TO-COS-REVIEW.md', `AUTHOR: ${author}\nVERDICT: PASS ${w.head}\n`); assert.equal((await trial(w)).status, 'refused'); });
test('two authors on two lines, one of them the reviewer, need another reviewer', async t => { const w = world(t); await w.verified(); w.verdict('T1-TO-COS-REVIEW.md', `AUTHOR: CoS\nAUTHOR: T1\nVERDICT: PASS ${w.head}\n`); assert.equal((await trial(w)).status, 'refused'); });
test('PASS and REVISE for the same commit in one file stop it', async t => { const w = world(t); await w.verified(); w.verdict('T1-TO-COS-REVIEW.md', `AUTHOR: CoS\nVERDICT: PASS ${w.head}\nVERDICT: REVISE ${w.head}\n`); assert.equal((await trial(w)).status, 'refused'); });
test('a quoted or fenced PASS is not a PASS', async t => { const w = world(t); await w.verified(); w.verdict('T1-TO-COS-REVIEW.md', `AUTHOR: CoS\nWhen it is ready I will write:\n\`\`\`\nVERDICT: PASS ${w.head}\n\`\`\`\n`); assert.equal((await trial(w)).status, 'refused'); });
for (const file of ['OWNER-TO-COS-X.md', 'CHATGPT-REVIEW-X.md', 'CODEX-TO-COS-X.md', 'REVIEW-BY-ATLAS.md', 'ATLAS_TO_COS.md'])
  test(`DO NOT MERGE stops it in ${file}`, async t => { const w = world(t); await w.verified(); w.verdict(file, `DO NOT MERGE ${w.head}\n`); assert.equal((await trial(w)).status, 'refused'); });
test('DO NOT MERGE stops it in a json review', async t => { const w = world(t); await w.verified(); w.verdict('ATLAS-TO-COS-X.json', JSON.stringify({ commit: w.head, result: 'REVISE' })); assert.equal((await trial(w)).status, 'refused'); });
const priv = { 'a phone number': 'Call +231 770 123 456.', 'an address with odd letters': 'josé@school.example', 'an address written with a space': 'person @ employer.example', 'a database address': 'postgres://u:made-up@h/db', 'an address in capitals': 'PERSON@EMPLOYER.EXAMPLE' };
for (const [name, text] of Object.entries(priv)) test(`a new document with ${name} goes to the owner`, t => assert.ok(judged(t, d => commit(d, 'docs/qa/second.md', text + '\n')).length, 'treated as ordinary'));
test('a plain document stays ordinary', t => assert.deepEqual(judged(t, d => commit(d, 'docs/qa/second.md', 'All 12 tests pass.\n')), []));

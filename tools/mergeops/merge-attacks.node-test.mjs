// T1's attacks on the first version of the merge gate, kept so that none of them works again.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ownerReasons, verifyCombination } from './merge.mjs';
import { put, run, world } from './merge-world.mjs';
const commit = (d, m) => { run(d, 'add', '-A'); run(d, 'commit', '-q', '-m', m); return run(d, 'rev-parse', 'HEAD'); };
// old file on main -> new file in the change; must go to the owner
const edits = {
  'guard loosened: lib/teacher/lessonAccess.ts': ['lib/teacher/lessonAccess.ts', 'export const canEdit = (l, me) => l.madeBy === me.id;\n', 'export const canEdit = (l, me) => true;\n'],
  'page no longer limits to the teacher': ['app/teacher/classes/page.tsx', 'const rows = await list({ teacherId: user.id });\n', 'const rows = await list({});\n'],
  'page no longer limits to the class': ['app/student/lessons/page.tsx', 'const rows = await list({ classId: mine });\n', 'const rows = await list({});\n'],
  'page drops its not-found guard': ['app/teacher/classes/page.tsx', 'if (!mine) notFound();\nshow();\n', 'show();\n'],
  'component shows phone, address and birthday': ['components/student/Card.tsx', 'export const C = ({ s }) => <p>{s.name}</p>;\n', 'export const C = ({ s }) => <p>{s.name} {s.phone} {s.address} {s.dateOfBirth} {s.medicalNotes}</p>;\n'],
  'rate limit removed': ['lib/rateLimit.ts', 'export const MAX = 5;\n', 'export const MAX = 5000000;\n'],
  'cost cap raised': ['lib/cost/budget.ts', 'export const DAILY_CAP = 5;\n', 'export const DAILY_CAP = 5000;\n'],
  'feature flag default turned on': ['lib/featureFlags.ts', 'export const labs = false;\n', 'export const labs = true;\n'],
  'line that starts with ++': ['components/A.tsx', 'let n = 0;\n', 'let n = 0;\n++ n; prisma.user.deleteMany();\n'],
};
for (const [name, [path, before, after]] of Object.entries(edits)) test(`owner list: ${name}`, t => {
  const w = world(t, d => { put(d, path, before); }); run(w.cwd, 'checkout', '-q', 'work'); put(w.cwd, path, after); const h = commit(w.cwd, 'x');
  assert.notDeepEqual(ownerReasons(w.cwd, w.head, h), [], 'treated as ordinary');
});
const T = '__tests__/security/a.test.ts', FULL = 'it("refuses", async () => {\n  expect((await go()).status).toBe(403);\n  expect(saved).toEqual([]);\n});\n';
const tests = { 'expected 403 becomes 200': FULL.replace('403', '200'), 'assertion deleted': FULL.replace('  expect((await go()).status).toBe(403);\n', ''), 'assertion made empty': FULL.replace('toBe(403)', 'toBeDefined()'),
  'skipIf(true)': FULL.replace('it(', 'it.skipIf(true)('), 'runIf(false)': FULL.replace('it(', 'it.runIf(false)('), 'it.fails': FULL.replace('it(', 'it.fails('), 'returns early': FULL.replace('{\n', '{\n  return;\n'), 'file emptied': '// moved\n' };
for (const [name, after] of Object.entries(tests)) test(`weakened test: ${name}`, t => {
  const w = world(t, d => put(d, T, FULL)); run(w.cwd, 'checkout', '-q', 'work'); put(w.cwd, T, after); const h = commit(w.cwd, 'x');
  assert.notDeepEqual(ownerReasons(w.cwd, w.head, h), [], 'treated as ordinary');
});
test('owner list: a picture that carries a script', t => { const w = world(t, d => put(d, 'public/a.svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>fetch("/api/me")</script></svg>\n')); assert.notDeepEqual(ownerReasons(w.cwd, w.main, w.head), [], 'treated as ordinary'); });
test('two merge bases: a change taken out of main is seen', t => {
  const w = world(t), c = w.cwd, at = n => { process.env.GIT_COMMITTER_DATE = process.env.GIT_AUTHOR_DATE = `2026-12-0${n}T00:00:00Z`; }; t.after(() => { delete process.env.GIT_COMMITTER_DATE; delete process.env.GIT_AUTHOR_DATE; });
  const results = [];
  for (const [m1, m2] of [[3, 2], [2, 3]]) {
    run(c, 'checkout', '-q', '--detach', w.main); at(1); put(c, 'lib/a.ts', 'open();\n'); const o = commit(c, 'o');
    at(m1); put(c, 'docs/side.md', 'x\n'); const side = commit(c, 'side');
    run(c, 'checkout', '-q', '--detach', o); at(m2); put(c, 'lib/a.ts', 'requireRole();\n'); const guard = commit(c, 'guard');
    at(4); run(c, 'merge', '-q', '--no-ff', '-m', 'main', side); const main = run(c, 'rev-parse', 'HEAD');
    run(c, 'checkout', '-q', '--detach', side); run(c, 'merge', '-q', '--no-ff', '--no-commit', guard); put(c, 'lib/a.ts', 'open();\n'); const head = commit(c, 'head');
    const tree = run(c, 'merge-tree', '--write-tree', main, head).split('\n')[0];
    results.push({ removed: run(c, 'show', `${tree}:lib/a.ts`) === 'open();', seen: ownerReasons(c, main, head).some(r => r.path === 'lib/a.ts') });
  }
  for (const r of results) assert.ok(!r.removed || r.seen, JSON.stringify(results));
});
for (const [name, line] of [['bold', h => `**VERDICT: REVISE ${h}**`], ['short commit', h => `VERDICT: REVISE ${h.slice(0, 12)}`], ['words after it', h => `VERDICT: REVISE ${h} (P1 open)`], ['lower case', h => `Verdict: REVISE ${h}`]]) test(`a REVISE written slightly differently still stops it: ${name}`, async t => {
  const w = world(t); await w.verified(); w.verdict('COS-TO-T1-X.md', `AUTHOR: T1\n${line(w.head)}\n`); assert.equal((await w.go({ execute: false })).status, 'refused');
});
test('switch: a hidden local edit of the policy', async t => {
  const w = world(t); await w.verified(); run(w.cwd, 'update-index', '--assume-unchanged', 'tools/mergeops/policy.json'); put(w.cwd, 'tools/mergeops/policy.json', '{"merge":{"enabled":true,"x":1}}');
  assert.ok((await w.go({ execute: false })).blocks.includes('tool-differs-from-main'));
});
test('switch: off on main, on in the caller', async t => {
  const w = world(t); await w.verified(); w.policy.merge.enabled = 'true'; assert.equal((await w.go()).status, 'refused'); w.policy.merge.enabled = undefined; assert.equal((await w.go()).status, 'refused'); assert.equal(w.s.merged, 0);
});
test('evidence: an ignored private settings file in the test folder', async t => {
  const w = world(t, d => { put(d, '.gitignore', 'node_modules\n/artifacts/\n.env.local\n'); }), dir = w.combine(); put(dir, '.env.local', 'X=1\n');
  await assert.rejects(verifyCombination({ cwd: w.cwd, worktree: dir, head: w.head, policy: w.policy }));
});
test('evidence: from a different main is not accepted', async t => {
  const w = world(t); await w.verified(); run(w.cwd, 'checkout', '-q', 'main'); put(w.cwd, 'docs/z.md', 'z\n'); const m = commit(w.cwd, 'z'); run(w.cwd, 'update-ref', 'refs/remotes/origin/main', m); w.s.main = m;
  assert.ok((await w.go()).blocks.includes('combination-not-tested')); assert.equal(w.s.merged, 0);
});
test('evidence: a test in the change cannot write its own pass', async t => {
  const w = world(t), dir = w.combine(), file = join(w.cwd, '.git/mergeops/merge.jsonl').replaceAll('\\', '/'), mods = new URL('.', import.meta.url).href;
  const code = `(async()=>{const {FileLedger}=await import('${mods}ledger.mjs');const {digest}=await import('${mods}core.mjs');const fs=require('fs');fs.mkdirSync(require('path').dirname('${file}'),{recursive:true});await new FileLedger('${file}').transact({id:'forged',type:'forged',details:{}});})()`;
  await assert.rejects(verifyCombination({ cwd: w.cwd, worktree: dir, head: w.head, policy: { ...w.policy, merge: { ...w.policy.merge, checks: [[process.execPath, '-e', code]] } } }), /record-changed/);
  assert.ok(!readFileSync(file, 'utf8').includes('forged')); assert.ok((await w.go({ execute: false })).blocks.includes('earlier-merge-needs-a-person'));
});
test('two merges at once: only one goes out', async t => {
  const w = world(t); await w.verified(); const r = await Promise.allSettled([w.go(), w.go()]); assert.equal(w.s.merged, 1, JSON.stringify(r.map(x => x.value?.blocks ?? x.reason?.message)));
});
test('a merge that broke off is remembered', async t => {
  const w = world(t); await w.verified(); const real = w.s; let on = true; Object.defineProperty(real, 'main', { configurable: true, get: () => w.main, set: () => { if (on) throw Error('network lost'); } });
  assert.equal((await w.go()).status, 'problem'); on = false; assert.ok((await w.go()).blocks.includes('earlier-merge-needs-a-person'));
});
test('a lost record file is noticed', async t => {
  const w = world(t); await w.verified(); const s = w.s; Object.defineProperty(s, 'deployment', { get: () => s.merged ? 2 : 1 }); await w.go();
  const file = join(w.cwd, '.git/mergeops/merge.jsonl'); writeFileSync(file, readFileSync(file, 'utf8').trim().split('\n').slice(0, 1).join('\n') + '\n');
  assert.ok((await w.go({ execute: false })).blocks.some(b => /records|earlier/.test(b)));
});

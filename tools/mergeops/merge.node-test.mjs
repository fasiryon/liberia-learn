import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergePullRequest, ownerReasons, rulesDigest, verifyCombination } from './merge.mjs';

const run = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
const put = (dir, path, text) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
const save = (dir, message) => { run(dir, 'add', '-A'); run(dir, 'commit', '-q', '-m', message); return run(dir, 'rev-parse', 'HEAD'); };
const RULES = [{ id: 1, name: 'r', enforcement: 'active', bypass_actors: [], conditions: {}, rules: [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'build', integration_id: 7 }] } }] }];
const template = mkdtempSync(join(tmpdir(), 'mergeops-merge-t-'));
test.after(() => rmSync(template, { recursive: true, force: true }));
{
  run(template, 'init', '-q', '-b', 'main');
  put(template, 'vercel.json', JSON.stringify({ git: { deploymentEnabled: { main: false } } }));
  put(template, '.gitignore', 'node_modules\n/artifacts/\n'); put(template, 'components/Card.tsx', 'export const Card = 1;\n');
  put(template, 'tools/mergeops/policy.json', '{"merge":{"enabled":true}}'); put(template, 'package.json', '{}\n');
  save(template, 'base');
}
function world(t, change = dir => put(dir, 'components/Card.tsx', 'export const Card = 2;\n')) {
  const root = mkdtempSync(join(tmpdir(), 'mergeops-merge-')), cwd = join(root, 'repo');
  t.after(() => rmSync(root, { recursive: true, force: true })); cpSync(template, cwd, { recursive: true });
  run(cwd, 'checkout', '-q', '-b', 'work'); change(cwd); const head = save(cwd, 'change');
  run(cwd, 'checkout', '-q', 'main'); put(cwd, 'docs/other.md', 'moved on\n'); const main = save(cwd, 'main moves');
  run(cwd, 'update-ref', 'refs/remotes/origin/main', main);
  const mailbox = join(cwd, 'artifacts/v4-coordination'); mkdirSync(mailbox, { recursive: true });
  const verdict = (name, text) => writeFileSync(join(mailbox, name), text);
  verdict('T1-TO-COS-REVIEW.md', `notes\nAUTHOR: CoS\nVERDICT: PASS ${head}\n`);
  const s = { merged: 0, main, pr: { number: 5, state: 'open', draft: false, merged: false, mergeable: true, changed_files: 1, head: { sha: head, repo: { full_name: 'o/r' } }, base: { ref: 'main', repo: { full_name: 'o/r' } } },
    rules: structuredClone(RULES), threads: { open: 0, more: false }, reviews: [], deployment: 1, checks: [{ id: 1, name: 'build', app: { id: 7 }, head_sha: head, status: 'completed', conclusion: 'success' }] };
  const github = { mainSha: () => s.main, pull: () => s.pr, rulesets: () => s.rules, threads: () => s.threads, reviews: () => s.reviews, checks: () => s.checks, latestDeployment: () => s.deployment,
    merge: (number, sha) => { s.merged += 1; const tree = run(cwd, 'merge-tree', '--write-tree', main, sha); s.mergeSha = run(cwd, 'commit-tree', tree, '-p', main, '-p', sha, '-m', 'merge'); s.main = s.mergeSha; s.pr = { ...s.pr, state: 'closed', merged: true, merge_commit_sha: s.mergeSha }; },
    fetch: () => run(cwd, 'update-ref', 'refs/remotes/origin/main', s.main) };
  const policy = { repository: 'o/r', base: 'main', requiredChecks: [{ name: 'build', appId: 7 }], merge: { enabled: true, rulesDigest: rulesDigest(RULES), reviewers: ['T1', 'COS'], checks: [[process.execPath, '-e', '0']] } };
  const combine = () => { const dir = join(root, 'both'); run(cwd, 'worktree', 'add', '-q', '--detach', dir, main); run(dir, 'merge', '-q', '--no-ff', '-m', 'test', head); return dir; };
  const verified = async () => verifyCombination({ cwd, worktree: combine(), head, policy });
  return { root, cwd, head, main, s, policy, verdict, combine, verified, go: (options = {}) => mergePullRequest({ cwd, number: 5, head, policy, github, toolDir: join(cwd, 'tools/mergeops'), execute: true, ...options }) };
}

test('it merges when every gate passes, and checks the result', async t => {
  const w = world(t); await w.verified(); const r = await w.go();
  assert.deepEqual(r.blocks, []); assert.equal(r.status, 'merged'); assert.equal(w.s.merged, 1);
});
test('a trial never merges', async t => {
  const w = world(t); await w.verified(); const r = await w.go({ execute: false });
  assert.equal(r.status, 'would-merge'); assert.equal(w.s.merged, 0);
});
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
for (const [reason, spoil] of Object.entries(refusals)) test(`refuses: ${reason}`, async t => {
  const w = world(t); await w.verified(); spoil(w); const r = await w.go();
  assert.deepEqual(r.blocks, [reason.trim()]); assert.equal(r.status, 'refused'); assert.equal(w.s.merged, 0);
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
test('the owner list: these always go to the owner', t => {
  const cases = ['prisma/schema.prisma', 'prisma/migrations/1/migration.sql', 'lib/auth.ts', 'middleware.ts', 'app/login/page.tsx', 'components/guardian/A.tsx', 'lib/homework/a.ts', 'components/grading/A.tsx', 'lib/reportCards/a.ts', 'curriculum/a.json',
    'lib/ai/a.ts', 'lib/agents/a.ts', 'tools/mergeops/a.mjs', '.github/workflows/a.yml', 'vercel.json', 'package.json', 'package-lock.json', 'docs/agents/a.md', 'AGENTS.md', '.gitattributes', 'app/api/x/route.ts', 'public/sw.js', '__tests__/setup.ts', 'scripts/a.ts', 'next.config.js', 'lib/privacy/a.ts', 'components/TeacherRoleGate.tsx'];
  const w = world(t, dir => { for (const path of cases) put(dir, path, 'changed\n'); });
  const found = ownerReasons(w.cwd, w.main, w.head).map(r => r.path); for (const path of cases) assert.ok(found.includes(path), path);
});
test('the owner list: ordinary work does not, and sensitive lines in ordinary files do', t => {
  const plain = world(t, dir => { put(dir, 'components/ui/Button.tsx', 'export const B = 1;\n'); put(dir, 'docs/guide.md', 'schoolId is explained here\n'); put(dir, '__tests__/a.test.ts', 'const schoolId = 1;\n'); put(dir, 'public/logo.png', 'a\0b'); });
  assert.deepEqual(ownerReasons(plain.cwd, plain.main, plain.head), []);
  for (const line of ['where: { schoolId }', 'await prisma.user.findMany()', 'process.env.SECRET', 'await openai.chat()', 'score = 100', 'await requireRole("TEACHER")', 'dangerouslySetInnerHTML', 'status: "PUBLISHED"', 'fetch("/api/x")']) {
    const w = world(t, dir => put(dir, 'components/Card.tsx', `${line}\n`)); assert.equal(ownerReasons(w.cwd, w.main, w.head).length, 1, line);
  }
});
test('the owner list: removed guards, deleted tests, links, hidden and unreadable files', t => {
  const w = world(t, dir => {
    put(dir, 'lib/a.ts', 'const a = 1;\0\n'); put(dir, 'components/Hidden.tsx', 'requireRole()\n'); put(dir, '.gitattributes', 'components/Hidden.tsx -diff\n');
    const blob = execFileSync('git', ['-C', dir, 'hash-object', '-w', '--stdin'], { input: 'x', encoding: 'utf8' }).trim(); run(dir, 'update-index', '--add', '--cacheinfo', `120000,${blob},components/Link.tsx`);
    run(dir, 'commit', '-q', '-m', 'link'); put(dir, 'x.txt', ''); run(dir, 'checkout', '--', 'components/Link.tsx');
  });
  const found = ownerReasons(w.cwd, w.main, w.head).map(r => r.path); for (const path of ['lib/a.ts', 'components/Hidden.tsx', 'components/Link.tsx']) assert.ok(found.includes(path), path);
});

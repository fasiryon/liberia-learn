import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { ownerReasons } from './merge.mjs';
import { put, run, world } from './merge-world.mjs';

test('the owner list: these always go to the owner', t => {
  const cases = ['prisma/schema.prisma', 'prisma/migrations/1/migration.sql', 'lib/auth.ts', 'middleware.ts', 'app/login/page.tsx', 'components/guardian/A.tsx', 'lib/homework/a.ts', 'components/grading/A.tsx', 'lib/reportCards/a.ts', 'curriculum/a.json',
    'lib/ai/a.ts', 'lib/agents/a.ts', 'tools/mergeops/a.mjs', '.github/workflows/a.yml', 'vercel.json', 'package.json', 'package-lock.json', 'docs/agents/a.md', 'AGENTS.md', '.gitattributes', 'app/api/x/route.ts', 'public/sw.js', '__tests__/setup.ts', 'scripts/a.ts', 'next.config.js', 'lib/privacy/a.ts', 'components/TeacherRoleGate.tsx', 'lib/env.ts', 'lib/featureFlags.ts', 'lib/moeAccess.ts', 'app/admin/students/[id]/page.tsx', 'components/student/Card.tsx', 'public/a.svg', 'app/globals.css'];
  const w = world(t, dir => { for (const path of cases) put(dir, path, 'changed\n'); });
  const found = ownerReasons(w.cwd, w.main, w.head).map(r => r.path); for (const path of cases) assert.ok(found.includes(path), path);
});
test('the owner list: ordinary work does not, and sensitive lines in ordinary files do', t => {
  const plain = world(t, dir => { put(dir, 'components/ui/Button.tsx', 'export const B = 1;\n'); put(dir, 'components/toolkit/tools/Ruler.tsx', 'export const R = 1;\n'); put(dir, 'docs/guide.md', 'schoolId is explained here\n'); put(dir, '__tests__/a.test.ts', 'const schoolId = 1;\n'); put(dir, 'public/logo.png', 'a\0b'); });
  assert.deepEqual(ownerReasons(plain.cwd, plain.main, plain.head), []);
  const lines = ['where: { schoolId }', 'await prisma.user.findMany()', 'process.env.SECRET', 'await openai.chat()', 'score = 100', 'await requireRole("TEACHER")', 'dangerouslySetInnerHTML', 'status: "PUBLISHED"', 'fetch("https://x.example/a")'];
  const w = world(t, dir => lines.forEach((line, i) => put(dir, `components/ui/Line${i}.tsx`, `${line}\n`)));
  assert.deepEqual(ownerReasons(w.cwd, w.main, w.head).map(r => r.reason), lines.map(() => 'sensitive-line'));
});
test('the owner list: a deleted test, and a test switched off', t => {
  const w = world(t, dir => { put(dir, '__tests__/a.test.ts', 'it("a", () => {});\n'); put(dir, '__tests__/b.test.ts', 'it("b", () => {});\n'); });
  run(w.cwd, 'checkout', '-q', 'work'); run(w.cwd, 'rm', '-q', '__tests__/a.test.ts'); put(w.cwd, '__tests__/b.test.ts', 'it.skip("b", () => {});\n'); run(w.cwd, 'add', '-A'); run(w.cwd, 'commit', '-q', '-m', 'weaker');
  assert.deepEqual(ownerReasons(w.cwd, w.head, run(w.cwd, 'rev-parse', 'HEAD')).map(r => r.reason), ['existing-test-changed', 'existing-test-changed']);
});
test('the owner list: removed guards, deleted tests, links, hidden and unreadable files', t => {
  const w = world(t, dir => {
    put(dir, 'lib/a.ts', 'const a = 1;\0\n'); put(dir, 'components/Hidden.tsx', 'requireRole()\n'); put(dir, '.gitattributes', 'components/Hidden.tsx -diff\n');
    const blob = execFileSync('git', ['-C', dir, 'hash-object', '-w', '--stdin'], { input: 'x', encoding: 'utf8' }).trim(); run(dir, 'update-index', '--add', '--cacheinfo', `120000,${blob},components/Link.tsx`);
    run(dir, 'commit', '-q', '-m', 'link'); put(dir, 'x.txt', ''); run(dir, 'checkout', '--', 'components/Link.tsx');
  });
  const found = ownerReasons(w.cwd, w.main, w.head).map(r => r.path); for (const path of ['lib/a.ts', 'components/Hidden.tsx', 'components/Link.tsx']) assert.ok(found.includes(path), path);
});

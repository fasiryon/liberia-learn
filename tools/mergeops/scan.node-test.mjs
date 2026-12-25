import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { nextStep, scan, verdicts } from './scan.mjs';

const reviewers = ['T1', 'COS'];
function world() {
  const cwd = mkdtempSync(join(tmpdir(), 'scan-')), git = (...a) => execFileSync('git', ['-C', cwd, '-c', 'user.name=x', '-c', 'user.email=x@users.noreply.github.com', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const commit = (file, text) => { writeFileSync(join(cwd, file), text); git('add', '-A'); git('commit', '-qm', file); return git('rev-parse', 'HEAD'); };
  git('init', '-qb', 'main'); commit('a.txt', 'one\n'); const from = (name, at = 'main') => git('checkout', '-qb', name, at);
  return { cwd, git, commit, from };
}
const steps = result => Object.fromEntries(result.branches.map(b => [b.name, b.step]));

test('every kind of branch gets the right next step', async () => {
  const w = world();
  w.git('branch', 'old-merged');
  w.from('clash'); w.commit('a.txt', 'two\n');
  w.from('squashed', 'old-merged'); w.commit('s.txt', 's\n');
  w.from('part', 'old-merged'); w.commit('p.txt', 'p\n');
  w.from('whole', 'part'); const whole = w.commit('q.txt', 'q\n'); w.git('branch', 'copy');
  w.from('waiting', 'old-merged'); w.commit('w.txt', 'w\n');
  w.git('checkout', '-q', '--orphan', 'island'); w.commit('i.txt', 'i\n');
  w.git('checkout', '-q', 'main'); w.commit('a.txt', 'three\n'); w.commit('s.txt', 's\n');
  const reviewFiles = [{ file: 'T1-TO-COS-X.md', text: `AUTHOR: CoS\nVERDICT: PASS ${whole}` }], refs = w.git('for-each-ref');
  const result = await scan({ cwd: w.cwd, base: 'main', reviewFiles, reviewers });
  const { copy, whole: kept, ...rest } = steps(result);
  assert.deepEqual(rest, { clash: 'fix', island: 'decide', 'old-merged': 'delete', part: 'delete', squashed: 'delete', waiting: 'review' });
  assert.deepEqual([copy, kept].sort(), ['delete', 'merge'], 'one of two equal branches stays');
  assert.equal(w.git('for-each-ref'), refs, 'nothing is changed');
  assert.deepEqual((await scan({ cwd: w.cwd, base: 'main', reviewFiles, reviewers, previous: result })).changes, []);
  w.git('checkout', '-qb', 'fresh'); w.commit('f.txt', 'f\n');
  assert.deepEqual((await scan({ cwd: w.cwd, base: 'main', reviewFiles, reviewers, previous: result })).changes, ['new: fresh (review)']);
});
test('unsaved work in a branch folder stops a delete proposal', async () => {
  const w = world(); w.git('branch', 'done'); const folder = `${w.cwd}-done`; w.git('worktree', 'add', '-q', folder, 'done');
  assert.equal(steps(await scan({ cwd: w.cwd, base: 'main', reviewers })).done, 'delete');
  writeFileSync(join(folder, 'mine.txt'), 'x');
  const [row] = (await scan({ cwd: w.cwd, base: 'main', reviewers })).branches;
  assert.equal(row.step, 'decide'); assert.match(row.why, /1 file\(s\) saved nowhere else/);
});
test('nothing is called spare while it holds the only copy of something', async () => {
  const w = world(); w.commit('.gitignore', '*.wav\nnode_modules\n'); w.git('update-ref', 'refs/remotes/origin/main', 'main');
  w.from('taken-out'); w.commit('only.txt', 'the only copy'); w.git('rm', '-q', 'only.txt'); w.git('commit', '-qm', 'take it out');
  w.git('checkout', '-q', 'main'); w.git('branch', 'voices'); w.git('branch', 'built');
  const folder = name => { const path = `${w.cwd}-${name}`; w.git('worktree', 'add', '-q', path, name); return path; };
  writeFileSync(join(folder('voices'), 'voice.wav'), 'x'); mkdirSync(join(folder('built'), 'node_modules')); writeFileSync(join(`${w.cwd}-built`, 'node_modules', 'x.js'), 'x');
  const adrift = `${w.cwd}-adrift`; w.git('worktree', 'add', '-q', '--detach', adrift, 'main'); writeFileSync(join(adrift, 'b.txt'), '2'); w.git('-C', adrift, 'add', '-A'); w.git('-C', adrift, 'commit', '-qm', 'adrift');
  w.commit('m.txt', 'only on the local main');
  const found = steps(await scan({ cwd: w.cwd, reviewers }));
  assert.equal(found['taken-out'], 'decide'); assert.equal(found.voices, 'decide'); assert.equal(found.built, 'delete');
  assert.equal(found['main (this computer only)'], 'decide'); assert.equal(Object.keys(found).filter(name => name.startsWith('no branch: ')).length, 1);
});
test('an author name must be one of the four exact names, and an example is not a PASS', () => {
  const sha = 'a'.repeat(40), of = text => verdicts([{ file: 'T1-TO-COS-A.md', text }], reviewers).size;
  for (const author of ['T1 (Claude)', 'T1.', 'T1 and CoS', 'the team', '']) assert.equal(of(`AUTHOR: ${author}\nVERDICT: PASS ${sha}`), 0, author);
  assert.equal(of(`AUTHOR: CoS\n\`\`\`\nVERDICT: PASS ${sha}\n\`\`\``), 0);
});
test('nobody passes their own work, a stranger does not count, and REVISE wins', () => {
  const sha = 'a'.repeat(40), pass = `AUTHOR: CoS\nVERDICT: PASS ${sha}`, of = (...files) => verdicts(files.map(([file, text]) => ({ file, text })), reviewers).get(sha)?.word;
  assert.equal(of(['COS-TO-T1-A.md', pass]), undefined);
  assert.equal(of(['BOT-TO-T1-A.md', pass]), undefined);
  assert.equal(of(['T1-TO-COS-A.md', `VERDICT: PASS ${sha}`]), undefined, 'no author named');
  assert.equal(of(['T1-TO-COS-A.md', pass]), 'PASS');
  assert.equal(of(['T1-TO-COS-A.md', `VERDICT: REVISE ${sha}`], ['T1-TO-COS-B.md', pass]), 'REVISE');
});
test('old work without a review asks for a decision and is never called spare', () => {
  assert.equal(nextStep({ ahead: 2, fit: 'clean', ageDays: 40, staleDays: 14 }).step, 'decide');
  assert.equal(nextStep({ ahead: 2, fit: 'conflict', ageDays: 40, staleDays: 14 }).step, 'decide');
  assert.equal(nextStep({ ahead: 2, fit: 'conflict', verdict: { word: 'PASS', by: 'T1' }, ageDays: 1, staleDays: 14 }).step, 'fix');
});

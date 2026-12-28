// Ways T1's review made an earlier version lose something. Each must stay refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { outcome, world } from './cleanup-world.mjs';

const branch = (target, sha) => ({ kind: 'delete-merged-branch', target, sha });
const tree = (target, sha) => ({ kind: 'remove-worktree', target, sha });

test('another letter case never reaches main or a checked-out branch', async t => {
  const w = world(t), main = w.g('rev-parse', 'main'); w.g('worktree', 'add', '-q', join(w.root, 'busy'), 'done');
  const results = await outcome(w.go([branch('Main', main), branch('Done', w.done), { kind: 'delete-remote-branch', target: 'origin/Main', sha: main }]));
  assert.deepEqual(results, [[false, 'protected'], [false, 'missing'], [false, 'protected']]);
  assert.equal(w.g('rev-parse', 'refs/heads/main'), main); assert.equal(w.g('rev-parse', 'refs/heads/done'), w.done);
});
test('a branch that only points to another branch is refused', async t => {
  const w = world(t), main = w.g('rev-parse', 'main'); w.g('symbolic-ref', 'refs/heads/alias', 'refs/heads/main');
  assert.deepEqual(await outcome(w.go([branch('alias', main)])), [[false, 'symbolic-branch']]);
  assert.equal(w.g('rev-parse', 'refs/heads/main'), main);
});
test('nothing is deleted on a remote with a second push address, or one that is not the named repository', async t => {
  const w = world(t), item = { kind: 'delete-remote-branch', target: 'origin/done', sha: w.done }, other = join(w.root, 'other.git');
  execFileSync('git', ['clone', '-q', '--bare', w.remote, other], { stdio: 'ignore' });
  assert.deepEqual(await outcome(w.go([item], { repository: 'someone/else' })), [[false, 'remote-address']]);
  assert.deepEqual(await outcome(w.go([item], { repository: undefined })), [[false, 'remote-address']]);
  w.g('remote', 'set-url', '--push', 'origin', other);
  assert.deepEqual(await outcome(w.go([item])), [[false, 'remote-address']]);
  assert.match(w.g('ls-remote', other, 'refs/heads/done'), new RegExp(w.done));
});
test('a repository inside node_modules, a link inside the worktree, or refs of its own keep a worktree', async t => {
  const w = world(t), nested = w.tree('nested', 'done'), linked = w.tree('linked', 'done'), own = w.tree('own', 'done');
  mkdirSync(join(nested, 'node_modules', 'mine'), { recursive: true }); execFileSync('git', ['init', '-q', join(nested, 'node_modules', 'mine')]);
  mkdirSync(join(linked, 'node_modules', 'real'), { recursive: true }); symlinkSync(join(linked, 'node_modules', 'real'), join(linked, 'node_modules', 'link'), 'junction');
  w.run(own, 'update-ref', 'refs/worktree/kept', w.unique);
  assert.deepEqual(await outcome(w.go([tree(nested, w.done), tree(linked, w.done), tree(own, w.done)])),
    [[false, 'nested-repository:node_modules/mine'], [false, 'linked-folder:node_modules/link'], [false, 'worktree-refs']]);
  for (const kept of [nested, linked, own]) assert.equal(existsSync(kept), true);
});
test('a branch in the middle of a rebase stays', async t => {
  const w = world(t), path = join(w.root, 'rebasing'); w.g('worktree', 'add', '-q', path, 'done');
  const state = join(w.run(path, 'rev-parse', '--absolute-git-dir'), 'rebase-merge');
  mkdirSync(state); writeFileSync(join(state, 'head-name'), 'refs/heads/done\n'); w.run(path, 'checkout', '-q', '--detach');
  assert.deepEqual(await outcome(w.go([branch('done', w.done)])), [[false, 'checked-out']]);
});
test('git location variables from the shell cannot point the checks at another repository', t => {
  const w = world(t), script = `const { cleanup } = await import(process.argv[1]); console.log(JSON.stringify((await cleanup(JSON.parse(process.argv[2]))).results[0].reason));`;
  const options = { cwd: w.repo, approval: { approvedBy: 'owner', approvedAt: '2026-12-24T03:00:00Z', items: [branch('unique', w.unique)] }, backup: w.bundle, ledgerPath: join(w.root, 'x.jsonl'), openPrs: [] };
  const said = execFileSync(process.execPath, ['--input-type=module', '-e', script, new URL('./cleanup.mjs', import.meta.url).href, JSON.stringify(options)], { encoding: 'utf8', env: { ...process.env, GIT_DIR: join(w.root, 'nowhere') } });
  assert.equal(said.trim(), '"not-in-main"');
});
test('open pull requests are read only after the backup is checked', async t => {
  const w = world(t); let asked = false, openPrs = async () => { asked = true; return [{ head: { ref: 'done' }, base: { ref: 'main' } }]; };
  await assert.rejects(w.go([], { openPrs, backup: join(w.root, 'none') }), /backup-unverified/); assert.equal(asked, false);
  assert.deepEqual(await outcome(w.go([{ kind: 'delete-remote-branch', target: 'origin/done', sha: w.done }], { openPrs })), [[false, 'open-pull-request']]);
});
test('commits that only a reflog holds must be in the backup', async t => {
  const w = world(t), path = join(w.root, 'amended'), items = [tree(path, w.done), branch('done', w.done)], bundle = join(w.root, 'with-reflog.bundle');
  w.g('worktree', 'add', '-q', path, 'done'); const dropped = w.commit('dropped', path); w.run(path, 'reset', '-q', '--hard', w.done); w.backup();
  assert.deepEqual(await outcome(w.go(items)), [[false, 'dropped-commits-not-in-backup'], [false, 'checked-out']]);
  w.g('bundle', 'create', '-q', bundle, '--all', '--reflog');
  assert.deepEqual(await outcome(w.go(items, { backup: bundle })), [[true, 'done'], [true, 'done']]);
  const restored = join(w.root, 'restored'); execFileSync('git', ['init', '-q', '--bare', restored]); w.run(restored, 'bundle', 'unbundle', bundle);
  assert.equal(w.run(restored, 'cat-file', '-t', dropped), 'commit');
});
test('a branch whose own reflog holds a dropped commit stays when the backup lacks it', async t => {
  const w = world(t); w.g('switch', '-q', 'done'); w.commit('dropped'); w.g('reset', '-q', '--hard', w.done); w.g('switch', '-q', 'main'); w.backup();
  assert.deepEqual(await outcome(w.go([branch('done', w.done)])), [[false, 'dropped-commits-not-in-backup']]);
});
test('a branch being bisected stays', async t => {
  const w = world(t), path = join(w.root, 'bisecting'); w.g('worktree', 'add', '-q', path, 'done'); w.run(path, 'bisect', 'start'); w.run(path, 'checkout', '-q', '--detach');
  assert.deepEqual(await outcome(w.go([branch('done', w.done)])), [[false, 'checked-out']]);
});
test('a push that arrives between the check and the deletion is never lost', async t => {
  const w = world(t), hook = join(w.repo, '.git', 'hooks', 'reference-transaction'), remote = w.remote.replaceAll('\\', '/');
  // Making the archive name is the last step before the deletion. Someone else pushes at that moment.
  mkdirSync(join(w.repo, '.git', 'hooks'), { recursive: true });
  writeFileSync(hook, `#!/bin/sh\n[ "$1" = committed ] && grep -q refs/archive/ && env -u GIT_DIR git -C "${remote}" update-ref refs/heads/done ${w.g('rev-parse', 'main')}\nexit 0\n`); chmodSync(hook, 0o755);
  const [[done, reason]] = await outcome(w.go([{ kind: 'delete-remote-branch', target: 'origin/done', sha: w.done }]));
  assert.equal(done, false); assert.match(reason, /^failed:/);
  assert.match(w.g('ls-remote', w.remote, 'refs/heads/done'), new RegExp(w.g('rev-parse', 'main')));
});
test('a worktree whose packages another worktree uses stays', async t => {
  const w = world(t), shared = w.tree('shared', 'done'), user = w.tree('user', 'done'), deep = w.tree('deep', 'done');
  mkdirSync(join(shared, 'node_modules', 'pkg'), { recursive: true });
  symlinkSync(join(shared, 'node_modules'), join(user, 'node_modules'), 'junction');
  assert.deepEqual(await outcome(w.go([tree(shared, w.done)])), [[false, 'used-by:user']]);
  assert.equal(existsSync(join(user, 'node_modules', 'pkg')), true);
  // The one that borrows can go, and then the shared one.
  assert.deepEqual(await outcome(w.go([tree(user, w.done), tree(shared, w.done)])), [[true, 'done'], [true, 'done']]);
  assert.equal(existsSync(deep), true);
});

// Test helper: a small repository with one reviewed change, and a stand-in for GitHub.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mergePullRequest, rulesDigest, verifyCombination } from './merge.mjs';

export const run = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
export const put = (dir, path, text) => { mkdirSync(join(dir, path, '..'), { recursive: true }); writeFileSync(join(dir, path), text); };
const save = (dir, message) => { run(dir, 'add', '-A'); run(dir, 'commit', '-q', '-m', message); return run(dir, 'rev-parse', 'HEAD'); };
const RULES = [{ id: 1, name: 'r', enforcement: 'active', bypass_actors: [], conditions: {}, rules: [{ type: 'required_status_checks', parameters: { required_status_checks: [{ context: 'build', integration_id: 7 }] } }] }];
const template = mkdtempSync(join(tmpdir(), 'mergeops-merge-t-'));
process.on('exit', () => rmSync(template, { recursive: true, force: true }));
{
  run(template, 'init', '-q', '-b', 'main');
  put(template, 'vercel.json', JSON.stringify({ git: { deploymentEnabled: { main: false } } }));
  put(template, '.gitignore', 'node_modules\n/artifacts/\n'); put(template, 'components/ui/Card.tsx', 'export const Card = 1;\n');
  put(template, 'tools/mergeops/policy.json', '{"merge":{"enabled":true}}'); put(template, 'package.json', '{}\n');
  save(template, 'base');
}
export function world(t, change = dir => put(dir, 'components/ui/Card.tsx', 'export const Card = 2;\n')) {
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
  return { root, mailbox, cwd, head, main, s, policy, verdict, combine, verified, go: (options = {}) => mergePullRequest({ cwd, number: 5, head, policy, github, toolDir: join(cwd, 'tools/mergeops'), execute: true, ...options }) };
}

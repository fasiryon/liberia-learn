// Merges a pull request into the base branch when every gate passes (owner's approval of 23 December 2026).
// A change on the owner's list is never merged here, whatever the gates say. Anything unknown, unanswered or unreadable is a refusal.
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { digest, isSha, redact } from './core.mjs';
import { FileLedger } from './ledger.mjs';

// Attributes come from an empty tree, so a .gitattributes in the change cannot hide a file's text.
const git = (cwd, args) => execFileSync('git', ['-C', cwd, '--attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904', '-c', 'core.quotepath=off', ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const commonDir = cwd => resolve(cwd, git(cwd, ['rev-parse', '--git-common-dir']).trim());
// One record for every worktree. A second file would let a halted merge be forgotten.
const ledgerFor = cwd => { const dir = join(commonDir(cwd), 'mergeops'); mkdirSync(dir, { recursive: true }); return new FileLedger(join(dir, 'merge.jsonl')); };
let counter = 0;
const note = (ledger, type, details, decide) => ledger.transact({ id: `${type}:${Date.now()}:${process.pid}:${++counter}`, type, at: new Date().toISOString(), details }, decide);

// ---- What always goes to the owner ----
const ASSET = /^public\/.*\.(?:png|jpe?g|webp|gif|avif|ico|svg|woff2?)$/i;
const TEST = /^__tests__\/.*\.test\.[jt]sx?$/;
const DOC = /^docs\/.*\.md$/;
const ORDINARY = /^(?:components|hooks|lib)\/.*\.(?:tsx?|css)$|^app\/(?!api\/).*\.(?:tsx|css)$/;
const TOPICS = [
  ['access', /auth|login|sign-?(?:in|up|out)|session|mfa|password|credential|permission|rbac|role|tenant|middleware|security|csrf|token|verify|register|enroll|impersonat/],
  ['privacy-or-safety', /privacy|consent|guardian|parent|safeguard|moderation|counsel|welfare|incident|sms|messag|notif|push|policy|legal|terms|export|share/],
  ['grades-or-records', /grad(?:e|ing)|report|transcript|promotion|assess|exam|quiz|score|scoring|mastery|academic|record|placement|homework|assignment|submission|certificat|attendance|waec|passport|progress|portfolio|learning-(?:authority|evidence|state|calibration)/],
  ['lesson-release', /curriculum|release|publish|content-(?:bundle|factory)|admission|governance|approval|visibility|preview/],
  ['ai-spending', /(?:^|[/.-])(?:ai|agents?|llm|openai|anthropic|claude|gpt|elevenlabs|higgsfield|canva|tts|narration|audio|media|video|prompts?|providers?|models?|evals?|finetune|rag|autonomous|tutor)(?=[/.-]|$)/],
  ['mergeops-or-rules', /mergeops|(?:^|\/)(?:agents|ops)\//],
  ['database', /prisma|migration|supabase|database|(?:^|[/.-])(?:db|sql)(?=[/.-]|$)/],
];
const LINES = /schoolId|tenantId|userId|studentId|require(?:Role|Permission|User|Auth)|assertPermission|getServerSession|authOptions|\brole\b|permission|prisma|\$(?:query|execute)Raw|process\.env|ENABLE_|NEXT_PUBLIC_|score|percent|grade|mastery|visibility|PUBLISHED|publish|release|approv|consent|safeguard|openai|anthropic|elevenlabs|gpt-|claude-|generate(?:Text|Object|Speech|Image)|completions?\b|dangerouslySetInnerHTML|\beval\b|new Function|child_process|https?:\/\/|localStorage|document\.cookie|["']use server["']|@ts-(?:ignore|nocheck)|eslint-disable/i;
const plainPath = path => path.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();

/** Why this change needs the owner. An empty list means it is ordinary work: a screen, a small fix, a test or a document. */
export function ownerReasons(cwd, base, head) {
  const from = git(cwd, ['merge-base', base, head]).trim(), out = [], add = (path, reason) => out.push({ path, reason });
  const raw = git(cwd, ['diff', '--raw', '--no-abbrev', '--no-renames', '-z', from, head]).split('\0').filter(Boolean);
  if (!raw.length) add('(none)', 'empty-change');
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [oldMode, newMode, , , status] = raw[i].slice(1).split(' '), path = raw[i + 1], name = plainPath(path);
    const topic = TOPICS.find(([, words]) => words.test(name));
    if (![oldMode, newMode].every(mode => ['000000', '100644'].includes(mode))) { add(path, 'not-an-ordinary-file'); continue; }
    if (TEST.test(path)) { if (status !== 'A' && status !== 'M') { add(path, 'test-removed'); continue; } }
    else if (topic) { add(path, topic[0]); continue; }
    else if (ASSET.test(path)) continue;
    else if (!DOC.test(path) && !ORDINARY.test(path)) { add(path, 'not-a-known-kind-of-file'); continue; }
    if (git(cwd, ['diff', '--numstat', '--no-renames', from, head, '--', `:(literal)${path}`]).startsWith('-')) { add(path, 'unreadable'); continue; }
    const changed = git(cwd, ['diff', '--unified=0', '--no-renames', '--no-ext-diff', '--no-textconv', from, head, '--', `:(literal)${path}`]).split('\n').filter(l => /^[+-]/.test(l) && !/^(?:\+\+\+|---) /.test(l));
    if (changed.some(l => l[0] === '+' && redact(l) !== l)) add(path, 'possible-secret');
    else if (TEST.test(path) ? changed.some(l => l[0] === '+' && /\.(?:skip|only|todo)\b|\bx(?:it|describe)\b/.test(l)) : !DOC.test(path) && changed.some(l => LINES.test(l))) add(path, TEST.test(path) ? 'test-switched-off' : 'sensitive-line');
  }
  return out;
}

// ---- The full test run on this change combined with the latest base ----
const KEEP_ENV = /^(?:PATH|PATHEXT|HOME|USERPROFILE|APPDATA|LOCALAPPDATA|PROGRAMFILES.*|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|TEMP|TMP|LANG|NUMBER_OF_PROCESSORS|PROCESSOR_ARCHITECTURE|OS)$/i;
const combined = (cwd, base, head) => { const tree = git(cwd, ['merge-tree', '--write-tree', base, head]).trim(); if (!isSha(tree)) throw Error('conflict'); return tree; };
/** Runs the policy's checks in a clean worktree that holds exactly base + head, and records the result. */
export function verifyCombination({ cwd, worktree, head, policy, print = () => {} }) {
  return (async () => {
    const base = git(cwd, ['rev-parse', `refs/remotes/origin/${policy.base}`]).trim(), tree = combined(cwd, base, head);
    const same = () => {
      if (git(worktree, ['rev-parse', 'HEAD^{tree}']).trim() !== tree) throw Error('wrong-combination');
      if (git(worktree, ['status', '--porcelain', '--untracked-files=all']).trim()) throw Error('not-clean');
    };
    same();
    // A linked package folder belongs to another worktree; generating the database client would change it there.
    if (lstatSync(join(worktree, 'node_modules'), { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('linked-node-modules');
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => KEEP_ENV.test(key))), DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x', DIRECT_URL: 'postgresql://x:x@127.0.0.1:1/x' };
    const results = [];
    for (const [program, ...args] of policy.merge.checks) {
      const run = spawnSync(program === 'node' ? process.execPath : program, args, { cwd: worktree, env, windowsHide: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      results.push({ check: [program, ...args].join(' ').slice(0, 200), exit: run.status });
      print(`exit ${run.status}\t${args.join(' ').slice(0, 120)}${run.status === 0 ? '' : `\n${redact(`${run.stdout ?? ''}${run.stderr ?? ''}`.slice(-3000))}`}`);
    }
    same();
    const details = { head, base, tree, checks: digest(policy.merge.checks), results, passed: results.length > 0 && results.every(r => r.exit === 0) };
    await note(ledgerFor(cwd), 'combination-tested', details);
    return details;
  })();
}

// ---- The gates ----
export const rulesDigest = rules => digest(rules.map(({ id, name, target, enforcement, bypass_actors, conditions, rules: list }) => ({ id, name, target, enforcement, bypass_actors, conditions, rules: list })).sort((a, b) => a.id - b.id));

/** Every author must have a PASS from somebody else, for exactly this commit. One REVISE for it stops the merge. */
function reviewGate(cwd, head, reviewers) {
  const dir = join(dirname(commonDir(cwd)), 'artifacts', 'v4-coordination'), passes = [];
  for (const file of readdirSync(dir).filter(f => f.endsWith('.md'))) {
    const text = readFileSync(join(dir, file), 'utf8');
    if (!text.includes(head)) continue;
    const lines = text.split(/\r?\n/).map(l => l.trim());
    if (lines.includes(`VERDICT: REVISE ${head}`)) return 'review-says-revise';
    const by = file.split('-TO-')[0].toUpperCase(), authors = lines.filter(l => l.startsWith('AUTHOR: ')).flatMap(l => l.slice(8).split(',')).map(a => a.trim().toUpperCase()).filter(Boolean);
    if (lines.includes(`VERDICT: PASS ${head}`) && reviewers.includes(by) && authors.length) passes.push({ by, authors });
  }
  const authors = new Set(passes.flatMap(p => p.authors));
  return authors.size && [...authors].every(author => passes.some(p => p.by !== author)) ? null : 'no-independent-review';
}
const OPEN = records => {
  let open = false;
  for (const r of records) { if (r.type === 'merge-started') open = true; if (['merge-finished', 'merge-abandoned', 'merge-resolved'].includes(r.type)) open = false; }
  return open;
};

function look({ cwd, number, head, policy, github, toolDir, ledger, own = false }) {
  const blocks = [], add = reason => { if (reason) blocks.push(reason); };
  const ask = (name, question) => { try { return question(); } catch { blocks.push(`gate-error:${name}`); return undefined; } };
  let base, tree, owner = [];
  if (policy.merge?.enabled !== true) add('switched-off');
  ask('records', () => { if (!own && OPEN(ledger.read())) add('earlier-merge-needs-a-person'); });
  ask('pull', () => {
    const pr = github.pull(number);
    if (pr.head.sha !== head) add('head-changed');
    if (pr.state !== 'open' || pr.draft || pr.merged || pr.mergeable !== true) add('not-an-open-pull-request');
    if (pr.base.ref !== policy.base || pr.head.repo?.full_name !== policy.repository || pr.base.repo?.full_name !== policy.repository) add('other-repository-or-base');
  });
  ask('base', () => { const known = git(cwd, ['rev-parse', `refs/remotes/origin/${policy.base}`]).trim(); if (github.mainSha() === known) base = known; else add('fetch-first'); });
  const rules = ask('rules', () => { const found = github.rulesets(); if (rulesDigest(found) !== policy.merge.rulesDigest) add('github-rules-changed'); return found; }) ?? [];
  ask('checks', () => {
    const runs = github.checks(head), wanted = [...policy.requiredChecks, ...rules.flatMap(r => r.rules ?? []).filter(r => r.type === 'required_status_checks').flatMap(r => r.parameters.required_status_checks).map(c => ({ name: c.context, appId: c.integration_id }))];
    for (const want of new Map(wanted.map(c => [`${c.name}:${c.appId}`, c])).values()) {
      const latest = runs.filter(r => r.name === want.name && r.app?.id === want.appId && r.head_sha === head).sort((a, b) => b.id - a.id)[0];
      if (latest?.status !== 'completed' || latest.conclusion !== 'success') add(`check:${want.name}`);
    }
  });
  ask('threads', () => { const t = github.threads(number); if (t.open !== 0 || t.more !== false) add('open-review-comments'); });
  ask('reviews', () => {
    const last = new Map(); for (const r of [...github.reviews(number)].sort((a, b) => a.id - b.id)) if (r.state !== 'COMMENTED') last.set(r.user?.login, r.state);
    if ([...last.values()].includes('CHANGES_REQUESTED')) add('changes-requested');
  });
  ask('independent-review', () => add(reviewGate(cwd, head, policy.merge.reviewers)));
  if (base) {
    ask('combination', () => {
      tree = combined(cwd, base, head);
      const last = ledger.read().filter(r => r.type === 'combination-tested' && r.details.tree === tree && r.details.checks === digest(policy.merge.checks)).at(-1);
      if (last?.details.passed !== true) add('combination-not-tested');
      // The merged commit's own settings decide whether the host deploys it.
      const suppressed = JSON.parse(git(cwd, ['show', `${tree}:vercel.json`])).git?.deploymentEnabled;
      if (suppressed !== false && suppressed?.[policy.base] !== false) add('merging-would-deploy');
    });
    ask('owner-list', () => { owner = ownerReasons(cwd, base, head); if (owner.length) add('owner-decides'); });
    // The gates that run must be the ones the owner approved into the base branch, not a local edit.
    ask('tool', () => { if (git(toolDir, ['diff', '--name-only', base, '--', '.']).trim() || git(toolDir, ['status', '--porcelain', '--untracked-files=all', '--', '.']).trim()) add('tool-differs-from-main'); });
  }
  return { blocks, owner, base, tree };
}

/** Looks at every gate. With execute it looks twice, merges once, and then checks what GitHub really did. */
export async function mergePullRequest({ cwd, number, head, policy, github, toolDir, execute = false }) {
  if (!Number.isSafeInteger(number) || !isSha(head)) throw Error('exact-pull-request-and-commit-required');
  const ledger = ledgerFor(cwd), question = { cwd, number, head, policy, github, toolDir, ledger }, first = look(question);
  const report = { number, head, ...first };
  if (first.blocks.length || !execute) {
    await note(ledger, 'merge-decision', { number, head, base: first.base, blocks: first.blocks, owner: first.owner.slice(0, 50), trial: !execute });
    return { ...report, status: first.blocks.length ? 'refused' : 'would-merge' };
  }
  const before = github.latestDeployment();
  await note(ledger, 'merge-started', { number, head, base: first.base, tree: first.tree }, records => !OPEN(records));
  const second = look({ ...question, own: true });
  if (second.blocks.length || second.tree !== first.tree || second.base !== first.base) {
    await note(ledger, 'merge-abandoned', { number, head, blocks: second.blocks });
    return { ...report, ...second, blocks: second.blocks.length ? second.blocks : ['base-moved'], status: 'refused' };
  }
  let problem = null, commit = null;
  try {
    github.merge(number, head); github.fetch();
    const pr = github.pull(number); commit = pr.merge_commit_sha;
    if (pr.merged !== true || !isSha(commit)) problem = 'GitHub does not show it as merged';
    else if (git(cwd, ['rev-parse', `${commit}^{tree}`]).trim() !== first.tree || git(cwd, ['rev-list', '--parents', '-n', '1', commit]).trim() !== [commit, first.base, head].join(' ')) problem = 'the result is not the combination that was tested';
    else if (github.latestDeployment() !== before) problem = 'a new deployment appeared';
    else if (rulesDigest(github.rulesets()) !== policy.merge.rulesDigest) problem = 'the GitHub rules changed during the merge';
  } catch (error) { problem = `the outcome is unclear: ${redact(String(error?.message ?? error)).slice(0, 300)}`; }
  // Without "merge-finished" every later merge is refused until a person has looked.
  await note(ledger, problem ? 'merge-problem' : 'merge-finished', { number, head, commit, problem });
  return { ...report, commit, problem, status: problem ? 'problem' : 'merged' };
}
/** A person looked at an unclear merge and says how it was settled. */
export const resolveMerge = ({ cwd, reason }) => { if (!reason?.trim()) throw Error('reason-required'); return note(ledgerFor(cwd), 'merge-resolved', { reason }, OPEN); };

/** GitHub through the operator's own gh sign-in; the token is never read here. */
export function ghClient({ cwd, repository, base, program = 'gh', email }) {
  const gh = (...args) => execFileSync(program, args, { cwd, encoding: 'utf8', windowsHide: true, timeout: 60000, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  const api = path => JSON.parse(gh('api', `repos/${repository}${path}`)), all = path => JSON.parse(gh('api', '--paginate', '--slurp', `repos/${repository}${path}`)).flat();
  const [owner, name] = repository.split('/');
  return {
    mainSha: () => api(`/commits/${base}`).sha, pull: number => api(`/pulls/${number}`),
    rulesets: () => all('/rulesets?per_page=100').map(r => api(`/rulesets/${r.id}`)),
    checks: sha => all(`/commits/${sha}/check-runs?filter=latest&per_page=100`).flatMap(page => page.check_runs),
    reviews: number => all(`/pulls/${number}/reviews?per_page=100`),
    threads: number => { const t = JSON.parse(gh('api', 'graphql', '-f', 'query=query($o:String!,$n:String!,$p:Int!){repository(owner:$o,name:$n){pullRequest(number:$p){reviewThreads(first:100){pageInfo{hasNextPage} nodes{isResolved}}}}}', '-f', `o=${owner}`, '-f', `n=${name}`, '-F', `p=${number}`)).data.repository.pullRequest.reviewThreads; return { open: t.nodes.filter(n => n.isResolved !== true).length, more: t.pageInfo.hasNextPage }; },
    latestDeployment: () => api('/deployments?per_page=1')[0]?.id ?? null,
    // "--admin" can only pass the owner-writes rule: the pinned rules give nobody a way past checks or history.
    merge: (number, sha) => { gh('pr', 'merge', String(number), '-R', repository, '--merge', '--admin', '--match-head-commit', sha, ...(email ? ['--author-email', email] : [])); },
    fetch: () => { git(cwd, ['fetch', '-q', 'origin', base]); },
  };
}

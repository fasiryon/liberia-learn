// Merges a pull request into the base branch when every gate passes (owner's approval of 23 December 2026).
// A change on the owner's list is never merged here, whatever the gates say. Anything unknown, unanswered or unreadable is a refusal.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { digest, isSha, redact } from './core.mjs';
import { FileLedger } from './ledger.mjs';
import { readReview } from './reviews.mjs';

// Attributes come from an empty tree, so a .gitattributes in the change cannot hide a file's text. Stand-in objects are ignored.
const git = (cwd, args) => execFileSync('git', ['--no-replace-objects', '-C', cwd, '--attr-source=4b825dc642cb6eb9a060e54bf8d69288fbee4904', '-c', 'core.quotepath=off', ...args], { encoding: 'utf8', windowsHide: true, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
const commonDir = cwd => resolve(cwd, git(cwd, ['rev-parse', '--git-common-dir']).trim());
// One record for every worktree. A second file would let a halted merge be forgotten.
const ledgerFor = cwd => { const dir = join(commonDir(cwd), 'mergeops'); mkdirSync(dir, { recursive: true }); return new FileLedger(join(dir, 'merge.jsonl')); };
// "Halted" is a file of its own, so losing the end of the record cannot forget it.
const haltFile = cwd => join(commonDir(cwd), 'mergeops', 'HALTED');
// Added, never replaced: one halt must not hide another.
const halt = (cwd, why) => { mkdirSync(dirname(haltFile(cwd)), { recursive: true }); appendFileSync(haltFile(cwd), `${why}\n`); };
const haltText = cwd => existsSync(haltFile(cwd)) ? readFileSync(haltFile(cwd), 'utf8') : '';
const unhalt = (cwd, own) => { if (haltText(cwd) === `${own}\n`) rmSync(haltFile(cwd)); };
// A long test run and a merge never overlap. A mark left by a program that has ended does not count.
const markFile = (cwd, name) => join(commonDir(cwd), 'mergeops', name);
const marked = (cwd, name) => { try { process.kill(Number(readFileSync(markFile(cwd, name), 'utf8')), 0); return true; } catch { return false; } };
/** Holds BUSY (checks running) or MERGING while the work runs. False when somebody else holds it. */
async function holding(cwd, name, work) {
  if (marked(cwd, name)) return false;
  const file = markFile(cwd, name); rmSync(file, { force: true });
  try { writeFileSync(file, String(process.pid), { flag: 'wx' }); } catch { return false; }
  try { await work(); return true; } finally { rmSync(file, { force: true }); }
}
const readRecord = ledger => existsSync(ledger.path) ? readFileSync(ledger.path, 'utf8') : '';
let counter = 0;
/** Another window may be writing to the record: wait for it briefly. */
async function note(ledger, type, details, decide) {
  const event = { id: `${type}:${Date.now()}:${process.pid}:${++counter}`, type, at: new Date().toISOString(), details };
  for (let tries = 0; ; tries++) {
    try { return await ledger.transact(event, decide); } catch (error) { if (error.code !== 'EEXIST' || tries >= 100) throw error; }
    await new Promise(done => setTimeout(done, 50));
  }
}

// ---- What always goes to the owner ----
const NOREPLY = /^(?:[\w.+-]+@users\.noreply\.github\.com|noreply@(?:github|anthropic|openai)\.com)$/i;
/** Nothing that names a private address or a secret is published without the owner. */
const privateText = text => redact(text) !== text || /\+\d[\d\s().-]{7,}\d/.test(text)
  || (text.match(/[\p{L}\p{N}_.+-]+\s?@\s?[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+)+/gu) ?? []).some(address => !NOREPLY.test(address));
// Only what is named here is ordinary. Everything else goes to the owner, so a new or forgotten place is safe by default.
// The owner decides whether this list grows.
const ORDINARY = {
  'new test': /^__tests__\/[\w./-]+\.test\.tsx?$/,
  'new review document': /^docs\/(?:reviews|qa|research)\/(?:[\w-]+\/)*[\w-]+\.md$/,
};
// Agents obey files with these names wherever they lie.
const OBEYED = /claude|codex|agent|skill|gemini|cursor|copilot/i;

/** Why this change needs the owner. An empty list means ordinary work. It compares the base with what the base would become. */
export function ownerReasons(cwd, base, head) {
  const tree = combined(cwd, base, head), out = [], add = (path, reason) => { if (!out.some(o => o.path === path && o.reason === reason)) out.push({ path, reason }); };
  const raw = git(cwd, ['diff', '--raw', '--no-abbrev', '--no-renames', '-z', base, tree]).split('\0').filter(Boolean);
  if (!raw.length) add('(none)', 'empty-change');
  const paths = new Set(), names = new Map();
  for (const path of git(cwd, ['ls-tree', '-r', '--name-only', '-z', tree]).split('\0').filter(Boolean)) names.set(path.toLowerCase(), (names.get(path.toLowerCase()) ?? 0) + 1);
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const [oldMode, newMode, , , status] = raw[i].slice(1).split(' '), path = raw[i + 1];
    paths.add(path);
    if (!Object.values(ORDINARY).some(kind => kind.test(path)) || (path.endsWith('.md') && OBEYED.test(path))) { add(path, 'not-on-the-ordinary-list'); continue; }
    // Only something new: changing a test can weaken it, and changing a document can change a rule.
    if (status !== 'A' || oldMode !== '000000' || newMode !== '100644') { add(path, 'not-a-new-ordinary-file'); continue; }
    if (git(cwd, ['diff', '--numstat', '--no-renames', base, tree, '--', `:(literal)${path}`]).startsWith('-')) { add(path, 'unreadable'); continue; }
    const text = git(cwd, ['show', `${tree}:${path}`]);
    if (path.endsWith('.md') ? privateText(text) : redact(text) !== text) add(path, 'possible-secret');
    // On Windows two such files are one file.
    if (names.get(path.toLowerCase()) > 1) add(path, 'differs-only-in-letter-case');
  }
  // The merge keeps every commit, so what a branch added and took out again would stay in the public history.
  for (const line of git(cwd, ['rev-list', '--parents', `${base}..${head}`]).split('\n').filter(Boolean)) {
    const [commit, ...parents] = line.split(' ');
    if (parents.length !== 1) { add(commit, 'not-a-plain-commit'); continue; }
    const [author, committer, names, message] = git(cwd, ['show', '-s', '--format=%ae%x00%ce%x00%an %cn%x00%B', commit]).split('\0');
    if (![author, committer].every(address => NOREPLY.test(address))) add(commit, 'commit-address');
    if (privateText(`${names}\n${message}`)) add(commit, 'commit-message');
    for (const path of git(cwd, ['diff', '--name-only', '--no-renames', '-z', parents[0], commit]).split('\0').filter(Boolean)) {
      if (!paths.has(path)) { add(path, 'only-inside-the-branch'); continue; }
      const text = git(cwd, ['ls-tree', commit, '--', `:(literal)${path}`]) ? git(cwd, ['show', `${commit}:${path}`]) : '';
      if (path.endsWith('.md') ? privateText(text) : redact(text) !== text) add(path, 'possible-secret');
    }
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
    // Ignored files, such as private settings, could change what the tests see.
    const extra = git(worktree, ['status', '--porcelain', '--ignored=matching', '--untracked-files=all', '-z']).split('\0').filter(l => l.startsWith('!! ')).map(l => l.slice(3)).find(p => !/^(?:.*\/)?node_modules\/$|^(?:\.next|coverage)\/$|\.tsbuildinfo$|^next-env\.d\.ts$/.test(p));
    if (extra) throw Error(`ignored-file:${extra}`);
    const ledger = ledgerFor(cwd), before = readRecord(ledger), halted = haltText(cwd);
    if (marked(cwd, 'MERGING')) throw Error('merge-running');
    // The checks run the change's code as this user, so somebody else must have read this exact commit first.
    if (reviewGate(cwd, head, policy.merge.reviewers)) throw Error('review-first');
    const reviews = reviewFiles(cwd, head);
    let details;
    if (!await holding(cwd, 'BUSY', async () => {
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => KEEP_ENV.test(key))), DATABASE_URL: 'postgresql://x:x@127.0.0.1:1/x', DIRECT_URL: 'postgresql://x:x@127.0.0.1:1/x' };
    const results = [];
    for (const [program, ...args] of policy.merge.checks) {
      const run = spawnSync(program === 'node' ? process.execPath : program, args, { cwd: worktree, env, windowsHide: true, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
      results.push({ check: [program, ...args].join(' ').slice(0, 200), exit: run.status });
      print(`exit ${run.status}\t${args.join(' ').slice(0, 120)}${run.status === 0 ? '' : `\n${redact(`${run.stdout ?? ''}${run.stderr ?? ''}`.slice(-3000))}`}`);
    }
    // The tests run code from the change as this user, so look at what they could reach. Nothing is put back over the record:
    // a look from another window may have added to it. Anything else stops every merge until a person has looked.
    const haltedNow = haltText(cwd);
    if (haltedNow !== halted) { halt(cwd, `a halt changed while tests of a change ran; before: ${halted.trim() || 'none'}`); throw Error('halt-changed'); }
    const now = readRecord(ledger); let added = null;
    try { if (now.startsWith(before)) { ledger.read(); added = now.slice(before.length).trim().split('\n').filter(Boolean).map(JSON.parse); } } catch { /* unreadable: treated as touched */ }
    if (!added || added.some(e => e.type !== 'merge-decision')) {
      if (existsSync(ledger.path)) copyFileSync(ledger.path, `${ledger.path}.touched-${Date.now()}`);
      halt(cwd, 'the record changed while tests of a change ran'); throw Error('record-changed');
    }
    if (digest(reviewFiles(cwd, head)) !== digest(reviews)) { halt(cwd, 'a review of this commit changed while tests of a change ran'); throw Error('reviews-changed'); }
    same();
    details = { head, base, tree, checks: digest(policy.merge.checks), results, passed: results.length > 0 && results.every(r => r.exit === 0) };
    await note(ledger, 'combination-tested', details);
    })) throw Error('checks-already-running');
    return details;
  })();
}

// ---- The gates ----
export const rulesDigest = rules => digest(rules.map(({ id, name, target, enforcement, bypass_actors, conditions, rules: list }) => ({ id, name, target, enforcement, bypass_actors, conditions, rules: list })).sort((a, b) => a.id - b.id));

const AGENT = /^(ATLAS|T1|T2|COS)-/i;
const LISTS = /^(?:COS-COMPLETION-LEDGER|COS-MASTER-WORKSTREAM-REGISTER|UNFINISHED-WORK-INDEX)\.md$/;
const reviewFiles = (cwd, head) => {
  const dir = join(dirname(commonDir(cwd)), 'artifacts', 'v4-coordination'), found = [];
  for (const file of readdirSync(dir).filter(f => /\.(?:md|txt|json)$/i.test(f)).sort()) {
    const bytes = readFileSync(join(dir, file));
    // Without the empty bytes, so that a file in another encoding is found too.
    if (!bytes.toString('latin1').replaceAll('\0', '').toLowerCase().includes(head.slice(0, 7))) continue;
    let text = null; try { if (!bytes.includes(0)) text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { /* not plain text */ }
    found.push({ file, text });
  }
  return found;
};
/**
 * Every author must have a PASS from somebody else, for exactly this commit. In a file that names this commit, every line
 * with the word "verdict" must be the exact PASS or REVISE form with a full commit. Any other wording stops the merge.
 * Any file naming this commit without its exact PASS line counts as a no, unless an author wrote it. That holds for the
 * owner's files and for names nobody planned for.
 */
function reviewGate(cwd, head, reviewers) {
  const passes = [], without = [];
  for (const { file, text } of reviewFiles(cwd, head)) {
    if (text === null) return 'unreadable-review';
    const { lines, said, authors, known } = readReview(text);
    if (lines.some(l => /\b(?:revised?|reject(?:ed)?|blocked)\b/i.test(l) && (l.match(/\b[0-9a-f]{7,40}\b/gi) ?? []).some(sha => head.startsWith(sha.toLowerCase())))) return 'review-says-revise';
    // These three running lists talk about every commit and are nobody's review: only a no on a line with this commit counts, above.
    if (LISTS.test(file)) continue;
    if (lines.some(l => /\bverdicts?\b/i.test(l.replace(/\S+\.(?:md|json)\b/gi, '')) && !/^VERDICT: (?:PASS|REVISE) [0-9a-f]{40}$/.test(l))) return 'review-says-revise';
    const by = file.split('-TO-')[0].toUpperCase(), pass = said.includes(`VERDICT: PASS ${head}`);
    if (pass && authors.length && !known) return 'unknown-author';
    if (pass && known && reviewers.includes(by)) passes.push({ by, authors });
    const agent = file.match(AGENT)?.[1].toUpperCase() ?? 'SOMEBODY ELSE';
    if (!pass) without.push(agent);
  }
  const authors = new Set(passes.flatMap(p => p.authors));
  if (authors.size && without.some(agent => !authors.has(agent))) return 'a-reviewer-has-not-passed-it';
  return authors.size && [...authors].every(author => passes.some(p => p.by !== author)) ? null : 'no-independent-review';
}
const OPEN = records => {
  let open = false;
  for (const r of records) { if (r.type === 'merge-started') open = true; if (['merge-finished', 'merge-abandoned', 'merge-resolved'].includes(r.type)) open = false; }
  return open;
};

/** Compares the bytes on disk with the base branch. Git's own status can be told to overlook a file. */
function sameAsBase(toolDir, base) {
  const wanted = new Map(git(toolDir, ['ls-tree', '-r', '-z', base, '--', '.']).split('\0').filter(Boolean).map(l => { const [info, file] = l.split('\t'); return [file, info.split(' ')[2]]; }));
  const found = readdirSync(toolDir, { recursive: true, withFileTypes: true }).filter(e => !e.isDirectory()).map(e => relative(toolDir, join(e.parentPath, e.name)).replaceAll('\\', '/'));
  // The same number Git gives a file, worked out here from the bytes, with Windows line ends read as plain ones.
  const blob = text => { const data = Buffer.from(text.replaceAll('\r\n', '\n')); return createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex'); };
  return wanted.size > 0 && found.length === wanted.size && found.every(file => wanted.get(file) === blob(readFileSync(join(toolDir, file), 'utf8')));
}

function look({ cwd, number, head, policy, github, toolDir, ledger, own = false }) {
  const blocks = [], add = reason => { if (reason) blocks.push(reason); };
  const ask = (name, question) => { try { return question(); } catch { blocks.push(`gate-error:${name}`); return undefined; } };
  let base, tree, owner = [];
  if (marked(cwd, 'BUSY')) add('checks-running');
  if (policy.merge?.enabled !== true) add('switched-off');
  ask('records', () => { if (!own && (existsSync(haltFile(cwd)) || OPEN(ledger.read()))) add('earlier-merge-needs-a-person'); });
  ask('pull', () => {
    const pr = github.pull(number);
    if (pr.head.sha !== head) add('head-changed');
    if (pr.state !== 'open' || pr.draft || pr.merged || pr.mergeable !== true) add('not-an-open-pull-request');
    if (privateText([pr.title, pr.body, pr.head.ref].map(text => text ?? '').join('\n'))) add('pull-request-text');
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
      const records = ledger.read(), last = records.slice(records.findLastIndex(r => r.type === 'merge-resolved') + 1).filter(r => r.type === 'combination-tested' && r.details.tree === tree && r.details.checks === digest(policy.merge.checks)).at(-1);
      if (last?.details.passed !== true) add('combination-not-tested');
      // Evidence from before a person had to settle something is not used again.
      // The merged commit's own settings decide whether the host deploys it.
      const suppressed = JSON.parse(git(cwd, ['show', `${tree}:vercel.json`])).git?.deploymentEnabled;
      if (suppressed !== false && suppressed?.[policy.base] !== false) add('merging-would-deploy');
    });
    ask('owner-list', () => { owner = ownerReasons(cwd, base, head); if (owner.length) add('owner-decides'); });
    // The gates that run must be the ones the owner approved into the base branch, not a local edit.
    ask('tool', () => { if (!sameAsBase(toolDir, base)) add('tool-differs-from-main'); });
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
  let outcome;
  const held = await holding(cwd, 'MERGING', async () => { outcome = await mergeOnce({ question, first, report }); });
  return held ? outcome : { ...report, blocks: ['merge-running'], status: 'refused' };
}
async function mergeOnce({ question, first, report }) {
  const { cwd, number, head, policy, github, ledger } = question, before = github.latestDeployment();
  await note(ledger, 'merge-started', { number, head, base: first.base, tree: first.tree }, records => !OPEN(records) && !existsSync(haltFile(cwd)));
  const own = `merge of #${number} started ${Date.now()} ${process.pid}`;
  halt(cwd, own);
  const second = look({ ...question, own: true });
  if (second.blocks.length || second.tree !== first.tree || second.base !== first.base) {
    await note(ledger, 'merge-abandoned', { number, head, blocks: second.blocks }); unhalt(cwd, own);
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
  if (problem) halt(cwd, `merge of #${number}: ${problem}`); else unhalt(cwd, own);
  return { ...report, commit, problem, status: problem ? 'problem' : 'merged' };
}
/** A person looked at an unclear merge and says how it was settled. */
export async function resolveMerge({ cwd, reason }) {
  if (!reason?.trim()) throw Error('reason-required');
  if (marked(cwd, 'MERGING')) throw Error('merge-running');
  await note(ledgerFor(cwd), 'merge-resolved', { reason }); rmSync(haltFile(cwd), { force: true });
}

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

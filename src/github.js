// Reads CI runs through the GitHub CLI, so no GitHub token has to be stored here.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseLog, logParts, isStatusJob } from './parse.js';
import { isMain } from './match.js';
import { pool } from './ledger.js';

const run = promisify(execFile);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const MOST = 25; // a job with more failed tests than this is a broken build, and its log parts are not worth keeping
const REPO = /^(?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+$/; // never only dots: this goes into an API path

export function readTarget(target, runId) {
  const m = String(target).match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)(?:\/attempts\/([1-9]\d*))?/);
  const repo = m?.[1] ?? target; const id = m?.[2] ?? runId;
  if (!REPO.test(repo) || !/^\d+$/.test(String(id))) throw new Error('Give a GitHub Actions run link, or owner/repo and a run number.');
  return { repo, id: String(id), attempt: m?.[3] ? +m[3] : undefined };
}

const REFUSED = /HTTP 4\d\d|not installed/; // asking again would give the same answer
/** Tries again when the connection drops or GitHub has a problem of its own. */
export async function steady(ask, wait = 1000) {
  for (let left = 3; ; left--) {
    try { return await ask(); } catch (e) { if (!left || REFUSED.test(e.message)) throw e; await sleep(wait * (4 - left)); }
  }
}

/** A job's log, or null when GitHub has deleted it. Any other problem is an error: a log we failed to read must not look like one that is gone. */
export async function logOf(ask) {
  try { return await ask(); } catch (e) { if (/HTTP (404|410)/.test(e.message)) return null; throw e; }
}

/** Every job of a run. GitHub gives 100 at a time. */
export async function allJobs(page) {
  const jobs = [];
  for (let p = 1; ; p++) {
    const d = await page(p);
    jobs.push(...d.jobs);
    if (jobs.length >= d.total_count || !d.jobs.length) return { jobs, total: d.total_count };
  }
}

let escapes = ['--allow-escape-sequences']; // newer gh versions need this for logs, older ones do not know it
export const api = (path, raw) => steady(() => ask(path, raw));
async function ask(path, raw = false) {
  try {
    const { stdout } = await run('gh', ['api', ...(raw ? escapes : []), path], { maxBuffer: 200e6, timeout: raw ? 180_000 : 60_000 });
    return raw ? stdout : JSON.parse(stdout);
  } catch (e) {
    if (raw && escapes.length && /unknown flag/.test(e.stderr)) { escapes = []; return ask(path, raw); }
    if (e.code === 'ENOENT') throw new Error('The GitHub CLI (gh) is not installed.');
    throw new Error(`GitHub: ${(e.stderr || e.message).trim().split('\n')[0]}`);
  }
}

const CLEAR = ['success', 'failure', 'skipped', 'neutral'];
/** The status jobs that other red jobs explain. None if a job was cancelled, timed out or missing from the list: the status job may be red because of that one. */
export function explained(gates, jobs, total = jobs.length) {
  if (jobs.length < total || jobs.some((j) => !CLEAR.includes(j.conclusion))) return [];
  const red = jobs.filter((j) => j.conclusion === 'failure' && !gates.includes(j));
  return gates.filter((g) => red.some((j) => j.completed_at <= g.started_at)).map((g) => g.name);
}

/** A pull request can come from a fork whose branch is called main too. That is somebody's change, not the project's main. */
export const branchOf = (repo, r) => (isMain(r.head_branch) && (r.head_repository?.full_name ?? repo).toLowerCase() !== repo.toLowerCase() ? `${r.head_branch} of a fork` : r.head_branch);

export async function failuresIn(repo, r, attempt) {
  const { jobs, total } = await allJobs((p) => api(`repos/${repo}/actions/runs/${r.id}/attempts/${attempt}/jobs?per_page=100&page=${p}`));
  const lost = []; const gates = []; let trouble; // lost: jobs without a log, for any reason. trouble: the first reason other than "deleted"
  const lists = await pool(jobs.filter((j) => j.conclusion === 'failure'), 4, async (j) => {
    const log = await logOf(() => api(`repos/${repo}/actions/jobs/${j.id}/logs`, true)).catch((e) => { trouble ??= e; return null; });
    if (log === null) { lost.push(j.name); return []; }
    const failed = parseLog(log);
    if (!failed.length && isStatusJob(log)) gates.push(j);
    const parts = failed.length <= MOST ? logParts(log, failed.map((t) => t.test)) : new Map();
    return failed.map((t) => ({ ...t, excerpt: parts.get(t.test), repo, branch: branchOf(repo, r), sha: r.head_sha, run: r.id, job: j.name, at: j.started_at, attempt }));
  });
  return { jobs, lost, trouble, status: explained(gates, jobs, total), failures: lists.flat() };
}

/** The failed tests of a run's newest attempt, or of the attempt that the link names. */
export async function readRun(repo, id, attempt) {
  const r = await api(`repos/${repo}/actions/runs/${id}${attempt ? `/attempts/${attempt}` : ''}`);
  if (r.status !== 'completed') throw new Error('That run has not finished yet.');
  return { run: r, ...(await failuresIn(repo, r, r.run_attempt)) };
}

/** The first time a job really ran again. GitHub also lists jobs that did not run again, with their old times. attempts: the job lists of attempt 2, 3 and so on. */
export function firstRerunOf(name, startedAt, attempts) {
  const j = attempts.map((jobs) => jobs.find((x) => x.name === name)).find((x) => x && x.started_at !== startedAt && ['success', 'failure'].includes(x.conclusion));
  return j ? { firstRerun: j.conclusion === 'success' ? 'passed' : 'failed', firstRerunAt: j.completed_at } : {};
}

/** What the reruns did to the failures of the first attempt. Empty when nobody has rerun it. */
export async function readRerun(repo, id) {
  const r = await api(`repos/${repo}/actions/runs/${id}`);
  if (r.status !== 'completed') throw new Error('That run has not finished yet.');
  if (r.run_attempt < 2) return [];
  const [first, last] = await Promise.all([failuresIn(repo, r, 1), failuresIn(repo, r, r.run_attempt)]);
  if (first.trouble || last.trouble) throw first.trouble ?? last.trouble; // half a comparison would leave out reruns that failed again
  const between = await pool(Array.from({ length: Math.min(r.run_attempt, 6) - 2 }, (_, i) => i + 2), 4, async (n) => (await allJobs((p) => api(`repos/${repo}/actions/runs/${r.id}/attempts/${n}/jobs?per_page=100&page=${p}`))).jobs);
  return first.failures.flatMap((x) => {
    const f = { ...x, ...firstRerunOf(x.job, x.at, [...between, last.jobs]) };
    const { conclusion: job, completed_at: rerunAt } = last.jobs.find((j) => j.name === f.job) ?? {};
    if (job === 'success') return [{ ...f, outcome: 'passed_on_rerun', rerunAt }];
    if (last.failures.some((y) => y.job === f.job && y.test === f.test)) return [{ ...f, outcome: 'failed_again', rerunAt }];
    return f.firstRerun === 'failed' ? [{ ...f, outcome: 'none' }] : []; // cancelled, skipped or red for another reason: says nothing about this test, but the rerun of the job did not help
  });
}

/** Runs the failed jobs of a run again. GitHub refuses this without write access to Actions. */
export async function startRerun(repo, id) {
  await run('gh', ['api', '--method', 'POST', `repos/${repo}/actions/runs/${id}/rerun-failed-jobs`], { timeout: 60_000 })
    .catch((e) => { throw new Error(`GitHub did not start the rerun: ${(e.stderr || e.message).trim().split('\n')[0]}`); });
}

/** Recent runs worth learning from: failed ones, and green ones that needed a rerun. */
export async function recentRuns(repo, { since, max = 60 }) {
  if (!REPO.test(repo)) throw new Error('Give the repo as owner/name.');
  const list = async (status, pages) => (await pool(Array.from({ length: pages }, (_, i) => i + 1), 5, (p) =>
    api(`repos/${repo}/actions/runs?status=${status}&per_page=100&page=${p}&created=%3E${since}`))).flatMap((d) => d.workflow_runs);
  const [failed, green] = await Promise.all([list('failure', 2), list('success', 5)]);
  return [...green.filter((r) => r.run_attempt > 1), ...failed].slice(0, max);
}

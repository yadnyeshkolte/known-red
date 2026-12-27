// Reads CI runs through the GitHub CLI, so no GitHub token has to be stored here.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parseLog, logParts, isStatusJob } from './parse.js';
import { pool } from './ledger.js';

const run = promisify(execFile);
const MOST = 25; // a job with more failed tests than this is a broken build, and its log parts are not worth keeping
const REPO = /^(?!\.+\/)[\w.-]+\/(?!\.+$)[\w.-]+$/; // never only dots: this goes into an API path

export function readTarget(target, runId) {
  const m = String(target).match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/actions\/runs\/(\d+)(?:\/attempts\/([1-9]\d*))?/);
  const repo = m?.[1] ?? target; const id = m?.[2] ?? runId;
  if (!REPO.test(repo) || !/^\d+$/.test(String(id))) throw new Error('Give a GitHub Actions run link, or owner/repo and a run number.');
  return { repo, id: String(id), attempt: m?.[3] ? +m[3] : undefined };
}

let escapes = ['--allow-escape-sequences']; // newer gh versions need this for logs, older ones do not know it
async function api(path, raw = false) {
  try {
    const { stdout } = await run('gh', ['api', ...(raw ? escapes : []), path], { maxBuffer: 200e6, timeout: raw ? 180_000 : 60_000 });
    return raw ? stdout : JSON.parse(stdout);
  } catch (e) {
    if (raw && escapes.length && /unknown flag/.test(e.stderr)) { escapes = []; return api(path, raw); }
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

export async function failuresIn(repo, r, attempt) {
  const { jobs, total_count: total } = await api(`repos/${repo}/actions/runs/${r.id}/attempts/${attempt}/jobs?per_page=100`);
  const lost = []; const gates = [];
  const lists = await pool(jobs.filter((j) => j.conclusion === 'failure'), 4, async (j) => {
    let log;
    try { log = await api(`repos/${repo}/actions/jobs/${j.id}/logs`, true); } catch { lost.push(j.name); return []; } // GitHub deletes old logs
    const failed = parseLog(log);
    if (!failed.length && isStatusJob(log)) gates.push(j);
    const parts = failed.length <= MOST ? logParts(log, failed.map((t) => t.test)) : new Map();
    return failed.map((t) => ({ ...t, excerpt: parts.get(t.test), repo, branch: r.head_branch, sha: r.head_sha, run: r.id, job: j.name, at: j.started_at, attempt }));
  });
  return { jobs, lost, status: explained(gates, jobs, total), failures: lists.flat() };
}

/** The failed tests of a run's newest attempt, or of the attempt that the link names. */
export async function readRun(repo, id, attempt) {
  const r = await api(`repos/${repo}/actions/runs/${id}${attempt ? `/attempts/${attempt}` : ''}`);
  if (r.status !== 'completed') throw new Error('That run has not finished yet.');
  return { run: r, ...(await failuresIn(repo, r, r.run_attempt)) };
}

/** What a rerun did to the failures of the first attempt. Empty when nobody has rerun it. */
export async function readRerun(repo, id) {
  const r = await api(`repos/${repo}/actions/runs/${id}`);
  if (r.status !== 'completed') throw new Error('That run has not finished yet.');
  if (r.run_attempt < 2) return [];
  const [first, last] = await Promise.all([failuresIn(repo, r, 1), failuresIn(repo, r, r.run_attempt)]);
  return first.failures.flatMap((f) => {
    const job = last.jobs.find((j) => j.name === f.job)?.conclusion;
    if (job === 'success') return [{ ...f, outcome: 'passed_on_rerun' }];
    if (last.failures.some((x) => x.job === f.job && x.test === f.test)) return [{ ...f, outcome: 'failed_again' }];
    return []; // cancelled, skipped or red for another reason: proves nothing
  });
}

/** Recent runs worth learning from: failed ones, and green ones that needed a rerun. */
export async function recentRuns(repo, { since, max = 60 }) {
  if (!REPO.test(repo)) throw new Error('Give the repo as owner/name.');
  const list = async (status, pages) => (await pool(Array.from({ length: pages }, (_, i) => i + 1), 5, (p) =>
    api(`repos/${repo}/actions/runs?status=${status}&per_page=100&page=${p}&created=%3E${since}`))).flatMap((d) => d.workflow_runs);
  const [failed, green] = await Promise.all([list('failure', 2), list('success', 5)]);
  return [...green.filter((r) => r.run_attempt > 1), ...failed].slice(0, max);
}

// Answers red checks before their rerun and scores the answers afterwards. The rules are in docs/LIVE.md.
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { asOf, cleanBranch, decide, keyOf, normalise, worst } from '../src/match.js';
import { api, branchOf, failuresIn } from '../src/github.js';
import { pool } from '../src/ledger.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPOS = ['vitejs/vite', 'prometheus/prometheus', 'containerd/containerd', 'yugabyte/meko'];
const MOST = 25; // the same limit as the command line
const DAY = 864e5;
const HISTORY = '2026-12-28'; // the day data/history.jsonl was read; saved with each answer that could use it

export const idOf = (a) => `${a.repo} ${a.run} ${a.job}`;

/** The reruns of each answer, first one first. */
const rerunsOf = (results) => Map.groupBy([...results].sort((x, y) => (x.attempt ?? 2) - (y.attempt ?? 2)), idOf);

/** What the memory holds: the published failures, and those met since, with the rerun results seen so far. */
export function memory(published, answers, results) {
  const reruns = rerunsOf(results); const id = (f) => `${f.repo} ${f.run} ${f.job} ${f.test}`;
  const all = new Map(published.map((f) => [id(f), f]));
  for (const a of answers) {
    const pass = reruns.get(idOf(a))?.find((r) => r.passed); // red again may be another test, so it says nothing here
    for (const { test, error } of a.tests) {
      const f = { repo: a.repo, test, error, branch: a.branch, sha: a.sha, run: a.run, job: a.job, at: a.at, ...(pass ? { outcome: 'passed_on_rerun', rerunAt: pass.rerunAt } : { outcome: 'none' }) };
      if (pass || all.get(id(f))?.outcome !== 'passed_on_rerun') all.set(id(f), f);
    }
  }
  return Map.groupBy([...all.values()].filter((f) => normalise(f.error)), keyOf);
}

/** One answer for each red job, by the same rules as the tool. */
export function answer(job, tests, known, now) {
  if (!tests.length) return { ...job, tests: [], answer: 'not_readable' };
  if (tests.length > MOST) return { ...job, tests: [], answer: 'too_many' };
  const list = tests.map(({ test, error }) => {
    const f = { ...job, test, error, attempt: 1 };
    return { test, error, ...decide(f, asOf(known.get(keyOf(f)) ?? [], now)) };
  });
  return { ...job, tests: list.map(({ test, error, verdict }) => ({ test, error, verdict })), answer: worst(list).verdict };
}

/** One rerun of one job. GitHub also lists jobs that did not run again, with their old times: those say nothing. */
export function resultOf(a, jobs, attempt = 2, before = []) {
  const j = jobs.find((x) => x.name === a.job);
  if (!j || j.started_at === a.at || before.some((r) => r.rerunAt === j.completed_at) || !['success', 'failure'].includes(j.conclusion)) return null;
  return { repo: a.repo, run: a.run, job: a.job, attempt, passed: j.conclusion === 'success', rerunAt: j.completed_at, late: a.saved >= j.completed_at };
}

/** For each answer: how many jobs, how many first reruns and how many of those passed, and how many jobs ever passed on the same commit. */
export function tally(answers, results) {
  const reruns = rerunsOf(results); const out = {};
  for (const a of answers) {
    const o = out[a.answer] ??= { answers: 0, rerun: 0, passed: 0, flaky: 0, late: 0 }; const [first, ...later] = reruns.get(idOf(a)) ?? []; o.answers++;
    if (first?.late) o.late++;
    else if (first) { o.rerun++; if (first.passed) o.passed++; if (first.passed || later.some((r) => r.passed)) o.flaky++; }
  }
  return out;
}

/** GitHub allows 1,000 requests an hour, so old answers take turns: new ones in every pass, after 6 hours in one of 4, after 2 days in one of 24. */
export function due(a, now, asked = now) {
  const age = asked - Date.parse(a.at); const turn = age < DAY / 4 ? 1 : age < 2 * DAY ? 4 : 24;
  return (a.run + Math.floor(now / 9e5)) % turn === 0;
}

const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

async function score(answers, results, save, all) {
  const reruns = rerunsOf(results); const now = Date.now();
  const open = answers.filter((a) => !reruns.get(idOf(a))?.some((r) => r.passed) && now - Date.parse(a.at) < 14 * DAY && (all || due(a, now)));
  await pool([...Map.groupBy(open, (a) => `${a.repo} ${a.run}`).values()], 4, async (list) => {
    const { repo, run } = list[0];
    try {
      const r = await api(`repos/${repo}/actions/runs/${run}`); const last = r.status === 'completed' ? r.run_attempt : r.run_attempt - 1;
      const seen = Math.min(...list.map((a) => Math.max(1, ...(reruns.get(idOf(a)) ?? []).map((x) => x.attempt ?? 2))));
      for (let n = seen + 1; n <= last; n++) {
        const { jobs } = await api(`repos/${repo}/actions/runs/${run}/attempts/${n}/jobs?per_page=100`);
        for (const a of list) {
          const before = results.filter((x) => idOf(x) === idOf(a));
          if (before.some((x) => x.passed || (x.attempt ?? 2) >= n)) continue;
          const x = resultOf(a, jobs, n, before); if (x) save(x);
        }
      }
    } catch (e) { console.error(`${repo} ${run}: ${e.message}`); } // the next pass asks again
  });
}

async function add(answers, results, save, version) {
  const published = [...JSON.parse(readFileSync(join(ROOT, 'data/failures.json'), 'utf8')), ...lines(join(ROOT, 'data/history.jsonl'))]; const known = memory(published, answers, results);
  const have = new Set(answers.map((a) => `${a.repo} ${a.run}`)); const since = new Date(Date.now() - 2 * DAY).toISOString().slice(0, 10);
  for (const repo of REPOS) {
    try {
      const { workflow_runs: runs } = await api(`repos/${repo}/actions/runs?status=failure&per_page=100&created=%3E${since}`);
      await pool(runs.filter((r) => r.run_attempt === 1 && !have.has(`${repo} ${r.id}`)), 4, async (r) => {
        try {
          const { jobs, trouble, status, failures } = await failuresIn(repo, r, 1);
          if (trouble) throw trouble;
          for (const j of jobs.filter((x) => x.conclusion === 'failure' && !status.includes(x.name))) {
            const job = { repo, run: r.id, job: j.name, branch: cleanBranch(branchOf(repo, r)), sha: r.head_sha, at: j.started_at };
            const now = new Date().toISOString(); const tests = failures.filter((f) => f.job === j.name);
            save({ saved: now, version, history: HISTORY, ...answer(job, tests, known, now) });
          }
        } catch (e) { console.error(`${repo} ${r.id}: ${e.message}`); }
      });
    } catch (e) { console.error(`${repo}: ${e.message}`); }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [what, folder] = process.argv.slice(2);
  if (!['add', 'score'].includes(what) || !folder) { console.error('node eval/live.js add|score <folder>'); process.exit(1); }
  mkdirSync(folder, { recursive: true });
  const files = { answers: join(folder, 'answers.jsonl'), results: join(folder, 'results.jsonl') };
  const answers = lines(files.answers); const results = lines(files.results);
  const saver = (list, file) => (x) => { list.push(x); appendFileSync(file, `${JSON.stringify(x)}\n`); };
  await score(answers, results, saver(results, files.results), what === 'score');
  if (what === 'add') await add(answers, results, saver(answers, files.answers), execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim());
  console.log(new Date().toISOString(), `${answers.length} answers, ${results.length} reruns`);
  for (const [name, list] of Object.entries({ 'with the first 303 failures': answers.filter((a) => !a.history), 'with the history since 1 November': answers.filter((a) => a.history) })) { console.log(name); console.table(tally(list, results)); }
}

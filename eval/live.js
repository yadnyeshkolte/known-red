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

export const idOf = (a) => `${a.repo} ${a.run} ${a.job}`;

/** What the memory holds: the published failures, and those met since, with the rerun results seen so far. */
export function memory(published, answers, results) {
  const done = new Map(results.map((r) => [idOf(r), r]));
  const met = answers.flatMap((a) => a.tests.map(({ test, error }) => {
    const r = done.get(idOf(a));
    return { repo: a.repo, test, error, branch: a.branch, sha: a.sha, run: a.run, job: a.job, at: a.at, ...(r?.passed ? { outcome: 'passed_on_rerun', rerunAt: r.rerunAt } : { outcome: 'none' }) }; // red again may be another test, so it says nothing here
  }));
  const id = (f) => `${f.repo} ${f.run} ${f.job} ${f.test}`; const all = new Map(met.map((f) => [id(f), f]));
  for (const f of published) if (!all.has(id(f))) all.set(id(f), f);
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

/** The rerun of one job. GitHub also lists jobs that did not run again, with their old start time: those say nothing. */
export function resultOf(a, jobs) {
  const j = jobs.find((x) => x.name === a.job);
  if (!j || j.started_at === a.at || !['success', 'failure'].includes(j.conclusion)) return null;
  return { repo: a.repo, run: a.run, job: a.job, passed: j.conclusion === 'success', rerunAt: j.completed_at, late: a.saved >= j.completed_at };
}

export function tally(answers, results) {
  const done = new Map(results.map((r) => [idOf(r), r])); const out = {};
  for (const a of answers) {
    const o = out[a.answer] ??= { answers: 0, rerun: 0, passed: 0, late: 0 }; const r = done.get(idOf(a)); o.answers++;
    if (r?.late) o.late++; else if (r) { o.rerun++; if (r.passed) o.passed++; }
  }
  return out;
}

const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

async function score(answers, results, save) {
  const done = new Set(results.map(idOf)); const open = answers.filter((a) => !done.has(idOf(a)) && Date.now() - Date.parse(a.at) < 14 * DAY);
  await pool([...Map.groupBy(open, (a) => `${a.repo} ${a.run}`).values()], 4, async (list) => {
    const { repo, run } = list[0];
    try {
      const r = await api(`repos/${repo}/actions/runs/${run}`);
      if (r.run_attempt < 2 || (r.run_attempt === 2 && r.status !== 'completed')) return;
      const { jobs } = await api(`repos/${repo}/actions/runs/${run}/attempts/2/jobs?per_page=100`);
      for (const a of list) { const x = resultOf(a, jobs); if (x) save(x); }
    } catch (e) { console.error(`${repo} ${run}: ${e.message}`); } // the next pass asks again
  });
}

async function add(answers, results, save, version) {
  const published = JSON.parse(readFileSync(join(ROOT, 'data/failures.json'), 'utf8')); const known = memory(published, answers, results);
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
            save({ saved: now, version, ...answer(job, tests, known, now) });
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
  await score(answers, results, saver(results, files.results));
  if (what === 'add') await add(answers, results, saver(answers, files.answers), execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim());
  console.log(new Date().toISOString(), `${answers.length} answers, ${results.length} reruns`); console.table(tally(answers, results));
}

// What the memory would have answered about each failure, over time. The dashboard's board is drawn from this, so the browser does not have to ask thousands of questions.
import { asOf, decide, worst } from './match.js';

const WEEK = 7 * 864e5; // after a week, an old break on main no longer counts (see decide)
const iso = (t) => new Date(t).toISOString();
/** What a branch that nobody has seen before would be told at one moment. */
export const askAt = (records, t) => decide({ ...records[0], branch: '\0your branch', sha: '\0now', at: iso(t + 1000), attempt: 1 }, asOf(records, iso(t)));

/** The answer as steps: [[from, verdict], …], from the first failure to `until`. It can only change when a record arrives, or a week after one. */
export function lifeOf(records, until) {
  const moments = new Set();
  for (const r of records) for (const at of [r.at, r.rerunAt, r.firstRerunAt]) if (at) for (const t of [Date.parse(at), Date.parse(at) + WEEK]) if (t + 1000 <= until) moments.add(t + 1000);
  const steps = [];
  for (const t of [...moments].sort((a, b) => a - b)) { const { verdict } = askAt(records, t); if (steps.at(-1)?.[1] !== verdict) steps.push([t, verdict]); }
  return steps;
}

/** The hand-checked cases that a visitor can judge on the first page. When several tests failed in the job, the one that explains least stands for it, and among equals the one with the longest name: the choice must not depend on the order in which Meko returns the records. */
export function judged(failures, cases) {
  const byKey = Map.groupBy(failures, (f) => f.key);
  return cases.flatMap((c) => {
    const mine = failures.filter((f) => f.key && f.repo === c.repo && f.run === c.run && f.job === c.job).sort((a, b) => b.test.length - a.test.length || (a.test + a.key < b.test + b.key ? -1 : 1)); if (!mine.length) return [];
    const asked = mine.map((f) => ({ f, ...decide({ ...f, attempt: 1 }, asOf(byKey.get(f.key), f.at)) })); const { f, verdict } = worst(asked);
    return [{ key: f.key, sha: f.sha, run: f.run, job: f.job, truth: c.truth, verdict }];
  });
}

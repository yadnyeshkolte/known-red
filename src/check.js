import { decide, worst, cleanBranch, normalise, keyOf } from './match.js';
import { readTarget, readRun, readRerun, recentRuns, startRerun, branchOf } from './github.js';
import { pool, toRecord } from './ledger.js';

const MOST = 25; // more failed tests than this in one run is a broken build, not a flake

/** Checks one failure against the ledger and saves the reasoning. */
export async function checkFailure(ledger, { excerpt, ...failure }, { trace = true } = {}) { // the log part is stored, never sent on with the answer
  const f = { ...failure, branch: cleanBranch(failure.branch) };
  const found = await ledger.find(f);
  const decision = decide(f, found.failures);
  const cause = found.causes.at(-1); // same repo, test and error, and approved: worth showing whatever the verdict
  const conversation = trace ? await ledger.trace(f, decision, cause).catch(() => undefined) : undefined; // an answer that cannot be saved is still an answer
  return { failure: f, ...decision, cause, conversation, known: found.failures.map((r) => ({ rid: r.rid, log: r.log })) };
}

/** Checks a whole GitHub run, then records its failures for the next agent. */
export async function checkRun(ledger, target, runId, opts, github = { readRun }) {
  const { repo, id, attempt } = readTarget(target, runId);
  const { run, jobs, failures, status } = await github.readRun(repo, id, attempt);
  const red = jobs.filter((j) => j.conclusion === 'failure').map((j) => j.name);
  // The same failure in five jobs is one question, so it costs one search.
  const distinct = [...Map.groupBy(failures, (f) => keyOf(f) ?? `${f.test} without error text`).values()];
  const results = await pool(distinct.slice(0, MOST), 4, async (same) => ({ ...await checkFailure(ledger, same[0], opts), jobs: same.map((f) => f.job) }));
  const known = new Map(results.flatMap((r) => r.known).map((r) => [r.rid, r]));
  const unsaved = await save(ledger, failures, known);
  const unread = red.filter((name) => !failures.some((f) => f.job === name) && !status.includes(name)); // a status job only repeats that another job failed
  return { repo, id, attempt: run.run_attempt, url: run.html_url, branch: cleanBranch(branchOf(repo, run)), red, unread, status, unsaved, results, notChecked: Math.max(0, distinct.length - MOST), answer: unread.length || distinct.length > MOST ? null : worst(results) };
}

/** Records the failures of a run and returns how many could not be saved. The agent is waiting for its answer, so this never throws. */
export async function save(ledger, failures, known) {
  let lost = 0;
  await pool(failures, 4, async (f) => {
    const r = known.get(toRecord(f).rid);
    try { await (!r ? ledger.addFailure(f) : r.log ? null : ledger.addLog(f)); } catch { lost++; }
  });
  return lost;
}

/** After a rerun: writes down whether it passed, so the next agent has proof instead of a guess. */
export async function recordRerun(ledger, target, runId, github = { readRerun }) {
  const { repo, id } = readTarget(target, runId);
  const outcomes = (await github.readRerun(repo, id)).filter((f) => normalise(f.error));
  return pool(outcomes, 4, async (f) => {
    const known = (await ledger.find(f)).failures.find((r) => r.rid === toRecord(f).rid);
    if (!known) await ledger.addFailure(f);
    else if (known.outcome !== f.outcome) await ledger.addOutcome(f, f.outcome);
    return { test: f.test, outcome: f.outcome, saved: known?.outcome !== f.outcome };
  });
}

/**
 * What the GitHub Action does each time a run finishes. A first attempt that failed is checked and saved. A later attempt is the proof, so its result is saved.
 * With `rerun`, "Seen before" is acted on: the failed jobs are run once more. Only for a first attempt, so it can never go round in circles.
 */
export async function follow(ledger, target, { rerun = false, github = { readRun, readRerun, startRerun } } = {}) {
  const { repo, id, attempt = 1 } = readTarget(target); const link = `https://github.com/${repo}/actions/runs/${id}`;
  const outcomes = attempt > 1 ? await recordRerun(ledger, link, undefined, github) : [];
  const checked = await checkRun(ledger, `${link}/attempts/${attempt}`, undefined, undefined, github);
  const started = rerun && attempt === 1 && checked.answer?.verdict === 'seen_before';
  if (started) await github.startRerun(repo, id);
  return { ...checked, outcomes, started };
}

/** Learns from a repo's recent history. */
export async function learn(ledger, repo, { days = 14, max = 60 } = {}) {
  const since = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const runs = await recentRuns(repo, { since, max });
  const lists = await pool(runs, 6, async (r) => {
    try {
      if (r.conclusion === 'success') return await readRerun(repo, r.id);
      const { failures, lost, trouble } = await readRun(repo, r.id);
      return trouble || (lost.length && !failures.length) ? null : failures; // null counts as unreadable
    } catch { return null; }
  });
  return { runs: runs.length, unreadable: lists.filter((l) => !l).length, ...await remember(ledger, lists.flatMap((l) => l ?? [])) };
}

/** Saves what is new: failures not seen yet, and rerun results for failures that were saved before their rerun. */
export async function remember(ledger, failures) {
  const have = new Map((await ledger.all()).failures.map((f) => [f.rid, f.outcome]));
  const usable = failures.filter((f) => normalise(f.error));
  const fresh = usable.filter((f) => !have.has(toRecord(f).rid));
  const proven = usable.filter((f) => { const r = toRecord(f); return have.has(r.rid) && r.outcome !== 'none' && r.outcome !== have.get(r.rid); });
  await pool(fresh, 6, (f) => ledger.addFailure(f));
  await pool(proven, 6, (f) => ledger.addOutcome(f, f.outcome));
  return { added: fresh.length, proven: proven.length };
}

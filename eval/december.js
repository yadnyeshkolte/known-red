// Replays every red job of four public projects from December 2026 in time order. The pass marks were written down before any of these logs was read. Runs that we had looked at while building are counted apart.
// Each answer sees only what had finished when that job finished. data/jobs.jsonl: the jobs and their reruns. data/history.jsonl: the failed tests that could be read.
import { readFileSync } from 'node:fs';
import { decide, keyOf, worst } from '../src/match.js';

const lines = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const idOf = (x) => `${x.repo} ${x.run} ${x.job}`;
export const MARKS = { first: 85, better: 10, coverage: 45, connection: 90 };

/** @param ask which jobs get an answer. All of them stay in the memory. */
export function replayDecember(jobs, failures, ask = (j) => j.at >= '2026-12-01') {
  const ends = new Map(jobs.map((j) => [idOf(j), j.end])); const inJob = Map.groupBy(failures, idOf); const memory = Map.groupBy(failures, keyOf);
  return jobs.filter(ask).map((j) => {
    if (j.kind !== 'read') return { ...j, answer: j.kind };
    const told = (inJob.get(idOf(j)) ?? []).map((f) => decide({ ...f, attempt: 1 }, memory.get(keyOf(f)).filter((m) => ends.get(idOf(m)) <= j.end && m.run !== j.run)
      .map((m) => (m.outcome === 'passed_on_rerun' && m.rerunAt <= j.end ? m : { ...m, outcome: 'none' }))));
    const connection = (inJob.get(idOf(j)) ?? []).some((f) => f.test.startsWith('Connection'));
    return { ...j, connection, answer: worst([...told, ...(j.bare ? [{ verdict: 'no_record' }] : [])]).verdict }; // bare: a failed test without error text
  });
}

/** For one answer: how many jobs, how many were rerun, how many of those passed the first time, and how many ever passed on the same commit. */
export function count(list) {
  const rerun = list.filter((j) => ['success', 'failure'].includes(j.second));
  return { jobs: list.length, rerun: rerun.length, first: rerun.filter((j) => j.second === 'success').length, ever: list.filter((j) => j.passed).length };
}

export function december(jobs = lines('../data/jobs.jsonl'), failures = lines('../data/history.jsonl')) {
  const all = replayDecember(jobs, failures);
  const sum = (list) => {
    const green = list.filter((j) => j.passed && !['status job', 'log deleted'].includes(j.answer));
    return { jobs: list.length, answers: Object.fromEntries(Object.entries(Object.groupBy(list, (j) => j.answer)).map(([k, l]) => [k, count(l)])), connection: count(list.filter((j) => j.connection)), coverage: { of: green.length, known: green.filter((j) => ['seen_before', 'main_broken'].includes(j.answer)).length } };
  };
  // The 12 failures that a person read and that a change fixed. We knew them already, so they are not part of `fresh`. They are asked again with the whole history.
  const known = new Set(JSON.parse(readFileSync(new URL('cases.json', import.meta.url))).filter((c) => c.truth === 'real').map(idOf));
  const real = replayDecember(jobs, failures, (j) => known.has(idOf(j)));
  return { marks: MARKS, real: { of: real.length, wrong: real.filter((j) => j.answer === 'seen_before').length }, fresh: sum(all.filter((j) => !j.looked)), all: sum(all) }; // fresh: without every run that we had looked at while building
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const r = december(); const pct = (a, b) => `${Math.round((a / b) * 100)}% (${a} of ${b})`;
  for (const [name, part] of [['Without the runs we had looked at before', r.fresh], ['All runs', r.all]]) {
    const { seen_before: seen, no_record: none } = part.answers;
    console.log(`\n${name}: ${part.jobs} red jobs`); console.table(part.answers);
    console.log(`"Seen before", passed the first rerun: ${pct(seen.first, seen.rerun)}. Needed: ${MARKS.first}%.`);
    console.log(`"No earlier record", the same: ${pct(none.first, none.rerun)}. "Seen before" had to be ${MARKS.better} points better.`);
    console.log(`Of the jobs that went red and then green, known before: ${pct(part.coverage.known, part.coverage.of)}. Needed: ${MARKS.coverage}%.`);
    console.log(`An outside server did not answer: ${part.connection.jobs} jobs, ${part.connection.rerun} rerun, ${part.connection.ever} of those passed. Needed: ${MARKS.connection}%. Too few to decide.`);
  }
  console.log(`\n${r.real.of} real failures that we already knew, asked again with this history. Wrongly called "Seen before": ${r.real.wrong}. Needed: 0.`);
}

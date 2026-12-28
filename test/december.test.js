import { test } from 'node:test';
import assert from 'node:assert/strict';
import { december, replayDecember } from '../eval/december.js';

const F = { repo: 'o/r', test: 'TestA', error: 'connection was lost while reading', sha: 'a' };
const job = (run, at, end, more) => ({ repo: 'o/r', run, job: 'go', at, end, kind: 'read', ...more });

test('the December result that is published comes out of the data in this repo', () => {
  const { fresh, all, real } = december(); const { seen_before: seen, no_record: none } = fresh.answers;
  assert.deepEqual([fresh.jobs, all.jobs], [2651, 2993]);
  assert.deepEqual([seen.first, seen.rerun, seen.ever, none.first, none.rerun, none.ever], [100, 134, 125, 64, 74, 72]);
  assert.deepEqual(real, { of: 12, wrong: 0 });
  assert.deepEqual(fresh.coverage, { of: 305, known: 128 });
  assert.deepEqual([fresh.connection.rerun, fresh.connection.ever], [4, 4]);
});

test('an answer does not see a rerun that had not finished yet', () => {
  const before = { ...F, run: 1, job: 'go', branch: 'a', at: '2026-12-01T01:00:00Z', outcome: 'passed_on_rerun', rerunAt: '2026-12-01T05:00:00Z' };
  const now = (run, at) => ({ ...F, run, job: 'go', branch: `b${run}`, sha: `s${run}`, at, outcome: 'none' });
  const jobs = [job(1, '2026-12-01T01:00:00Z', '2026-12-01T01:10:00Z'), job(2, '2026-12-01T04:00:00Z', '2026-12-01T04:10:00Z'), job(3, '2026-12-01T06:00:00Z', '2026-12-01T06:10:00Z')];
  assert.deepEqual(replayDecember(jobs, [before, now(2, '2026-12-01T04:00:00Z'), now(3, '2026-12-01T06:00:00Z')]).map((j) => j.answer), ['no_record', 'seen_unproven', 'seen_before']);
});

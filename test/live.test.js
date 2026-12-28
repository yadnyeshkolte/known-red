import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, memory, resultOf, tally } from '../eval/live.js';

const job = { repo: 'o/r', run: 1, job: 'linux', branch: 'mine', sha: 'a', at: '2026-12-28T10:00:00Z' };
const t = { test: 'TestClock', error: 'clock_test.go:10: want 1, got 2' };
const other = { ...job, ...t, run: 2, branch: 'theirs', sha: 'b', at: '2026-12-27T10:00:00Z', outcome: 'passed_on_rerun', rerunAt: '2026-12-28T12:00:00Z' };

test('live: an answer never uses a rerun that had not finished yet', () => {
  const known = memory([other], [], []);
  assert.equal(answer(job, [t], known, '2026-12-28T11:00:00Z').answer, 'seen_unproven');
  assert.equal(answer(job, [t], known, '2026-12-28T13:00:00Z').answer, 'seen_before');
  assert.equal(answer(job, [], known, '2026-12-28T13:00:00Z').answer, 'not_readable');
});

test('live: failures met on the way join the memory, with their rerun', () => {
  const a = { ...answer({ ...job, run: 2, branch: 'theirs', sha: 'b', at: '2026-12-27T10:00:00Z' }, [t], new Map(), '2026-12-27T11:00:00Z'), saved: '2026-12-27T11:00:00Z' };
  const r = resultOf(a, [{ name: 'linux', started_at: '2026-12-27T12:00:00Z', completed_at: '2026-12-27T12:30:00Z', conclusion: 'success' }]);
  assert.equal(answer(job, [t], memory([], [a], []), '2026-12-28T11:00:00Z').answer, 'seen_unproven');
  assert.equal(answer(job, [t], memory([], [a], [r]), '2026-12-28T11:00:00Z').answer, 'seen_before');
});

test('live: only a job that really ran again counts, and a late answer is never scored', () => {
  const a = { ...job, saved: '2026-12-28T11:00:00Z', answer: 'seen_before', tests: [] }; const j = { name: 'linux', started_at: '2026-12-28T10:30:00Z', conclusion: 'success' };
  assert.equal(resultOf(a, [{ ...j, started_at: a.at, completed_at: '2026-12-28T10:10:00Z' }]), null);
  assert.equal(resultOf(a, [{ ...j, conclusion: 'cancelled' }]), null);
  const late = resultOf(a, [{ ...j, completed_at: '2026-12-28T10:50:00Z' }]); const good = resultOf(a, [{ ...j, completed_at: '2026-12-28T11:50:00Z' }]);
  assert.deepEqual(tally([a], [late]), { seen_before: { answers: 1, rerun: 0, passed: 0, late: 1 } });
  assert.deepEqual(tally([a], [good]), { seen_before: { answers: 1, rerun: 1, passed: 1, late: 0 } });
});

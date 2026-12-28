import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answer, due, memory, resultOf, tally } from '../eval/live.js';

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
  assert.deepEqual(tally([a], [late]), { seen_before: { answers: 1, rerun: 0, passed: 0, flaky: 0, late: 1 } });
  assert.deepEqual(tally([a], [good]), { seen_before: { answers: 1, rerun: 1, passed: 1, flaky: 1, late: 0 } });
});

test('live: a pass on a later attempt proves it flaky, but does not count as a passed first rerun', () => {
  const a = { ...job, saved: '2026-12-28T11:00:00Z', answer: 'seen_before', tests: [{ ...t, verdict: 'seen_before' }] };
  const red = resultOf(a, [{ name: 'linux', started_at: '2026-12-28T12:00:00Z', completed_at: '2026-12-28T12:10:00Z', conclusion: 'failure' }], 2);
  const green = resultOf(a, [{ name: 'linux', started_at: '2026-12-28T13:00:00Z', completed_at: '2026-12-28T13:10:00Z', conclusion: 'success' }], 3, [red]);
  assert.equal(resultOf(a, [{ name: 'linux', started_at: '2026-12-28T12:00:00Z', completed_at: '2026-12-28T12:10:00Z', conclusion: 'failure' }], 3, [red]), null, 'not run again in attempt 3');
  assert.deepEqual(tally([a], [red]), { seen_before: { answers: 1, rerun: 1, passed: 0, flaky: 0, late: 0 } });
  assert.deepEqual(tally([a], [red, green]), { seen_before: { answers: 1, rerun: 1, passed: 0, flaky: 1, late: 0 } });
  const [f] = memory([], [a], [red, green]).values().next().value;
  assert.deepEqual([f.outcome, f.rerunAt], ['passed_on_rerun', '2026-12-28T13:10:00Z']);
});

test('live: the published history keeps a pass that the live test has not seen', () => {
  const a = { ...job, run: 2, sha: 'b', saved: '2026-12-28T11:00:00Z', answer: 'no_record', tests: [{ ...t, verdict: 'no_record' }] };
  assert.equal(memory([other], [a], []).values().next().value[0].outcome, 'passed_on_rerun');
});

test('live: old answers are checked less often, and none is forgotten', () => {
  const now = Date.parse('2026-12-28T12:00:00Z'); const at = (hours) => new Date(now - hours * 36e5).toISOString(); const turns = (hours) => Array.from({ length: 96 }, (_, i) => due({ run: 7, at: at(hours) }, now + i * 9e5, now)).filter(Boolean).length;
  assert.equal(turns(1), 96); assert.equal(turns(24), 24); assert.equal(turns(200), 4);
});

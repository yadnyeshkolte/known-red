import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalise, keyOf, cleanBranch, decide, worst } from '../src/match.js';
import { readTarget } from '../src/github.js';

const base = { repo: 'o/r', test: 'TestA', error: 'got 5, want 6' };
const now = { ...base, branch: 'mine', sha: 'now', at: '2026-12-10' };
const rec = (o) => ({ ...base, branch: 'other', sha: 's1', at: '2026-12-01', outcome: 'none', ...o });
const verdict = (records, f = now) => decide(f, records).verdict;

test('numbers, paths and source locations do not count as error text', () => {
  assert.equal(normalise('a_test.go:12: got 5 in /tmp/x1/y'), 'got in');
  assert.equal(normalise('querier_test.go:4885:'), '');
  assert.equal(keyOf({ ...base, error: 'querier_test.go:4885:' }), null);
  assert.equal(keyOf(base), keyOf({ ...base, repo: 'O/R', error: 'got 7, want 8' }));
  assert.notEqual(keyOf(base), keyOf({ ...base, test: 'TestB' }));
});

test('a long error keeps its key when a number gets longer', () => {
  const e = (port) => `exit 1, output "Port ${port} is in use by another program, moved to ${port}1, set in /tmp/x${port}/c.toml ${'and then some more words '.repeat(12)}`.slice(0, 300);
  assert.equal(keyOf({ ...base, error: e(80) }), keyOf({ ...base, error: e(49714) }));
});

test('a repo name made of dots is refused', () => {
  assert.throws(() => readTarget('../..', '1')); assert.throws(() => readTarget('https://github.com/a/../actions/runs/1'));
  assert.equal(readTarget('vercel/next.js', '1').repo, 'vercel/next.js');
});

test('a personal branch prefix is removed, a usual one stays', () => {
  assert.equal(cleanBranch('jane/topic'), 'topic');
  assert.equal(cleanBranch('fix/topic'), 'fix/topic');
  assert.equal(cleanBranch('main'), 'main');
});

test('seen before needs a rerun that passed', () => {
  assert.equal(verdict([rec({ outcome: 'passed_on_rerun' })]), 'seen_before');
  assert.equal(verdict([rec({})]), 'seen_unproven');
  assert.equal(verdict([rec({ outcome: 'failed_again' })]), 'seen_unproven');
});

test('a different test, error or repo is never evidence', () => {
  for (const o of [{ test: 'TestB' }, { error: 'connection refused' }, { repo: 'o/other' }]) {
    const d = decide(now, [rec({ outcome: 'passed_on_rerun', ...o })]);
    assert.equal(d.verdict, 'no_record');
    assert.equal(d.ignored, 1);
  }
});

test('the same branch, the same commit and later failures do not count', () => {
  for (const o of [{ branch: 'mine' }, { sha: 'now' }, { at: '2026-12-11' }]) assert.equal(verdict([rec({ outcome: 'passed_on_rerun', ...o })]), 'no_record');
});

test('main is broken after two red commits with no later pass', () => {
  const main = [rec({ branch: 'main', sha: 'm1', at: '2026-12-05' }), rec({ branch: 'main', sha: 'm2', at: '2026-12-06' })];
  assert.equal(verdict(main), 'main_broken');
  assert.equal(verdict(main.slice(1)), 'seen_unproven');
  assert.equal(verdict(main, { ...now, at: '2026-12-30' }), 'seen_unproven', 'an old break on main is not a current one');
  assert.equal(verdict([...main, rec({ outcome: 'passed_on_rerun', at: '2026-12-01' })]), 'main_broken');
  assert.equal(verdict([...main, rec({ outcome: 'passed_on_rerun', at: '2026-12-07' })]), 'seen_before');
});

test('red again after a rerun is yours, whatever the history says', () => {
  assert.equal(verdict([rec({ outcome: 'passed_on_rerun' })], { ...now, attempt: 2 }), 'failed_again');
});

test('a failure without error text cannot be excused', () => {
  assert.equal(verdict([rec({ error: '', outcome: 'passed_on_rerun' })], { ...now, error: '' }), 'no_record');
});

test('a run is only as excusable as its worst test', () => {
  assert.equal(worst([{ verdict: 'seen_before' }, { verdict: 'no_record' }]).verdict, 'no_record');
  assert.equal(worst([]), null);
});

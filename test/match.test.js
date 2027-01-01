import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalise, keyOf, cleanBranch, decide, worst, asOf } from '../src/match.js';
import { readTarget } from '../src/github.js';
import { report } from '../src/report.js';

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
  const link = 'https://github.com/a/b/actions/runs/12';
  assert.deepEqual([link, `${link}/attempts/3`, `${link}/attempts/0`, `${link}/job/7`].map((l) => readTarget(l).attempt), [undefined, 3, undefined, undefined]);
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

test('on main, earlier commits on main count, so a project without branches gets an answer too', () => {
  const head = { ...now, branch: 'main' }; const red = (n) => rec({ branch: 'main', sha: `commit${n}`, at: `2026-12-0${n}` });
  const d = decide(head, [red(5), red(6), red(7)]);
  assert.equal(d.verdict, 'main_broken'); assert.equal(d.title, 'Main was already failing this way');
  assert.match(d.reason, /^3 earlier commits on main .* commit5, on 2026-12-05/);
  assert.equal(verdict([red(5)], head), 'seen_unproven', 'one red commit does not make main broken');
  assert.equal(verdict([rec({ branch: 'main', sha: 'x', outcome: 'passed_on_rerun' })], head), 'seen_before');
  assert.equal(verdict([red(5), red(6)], { ...head, attempt: 2 }), 'failed_again');
  assert.doesNotMatch(d.title + d.advice + d.reason, /another branch|other branch/);
});

test('on main, an old break that ended is not counted as the start of this one', () => {
  const at = (sha, day) => rec({ branch: 'main', sha, at: day });
  const d = decide({ ...now, branch: 'main' }, [at('oldbreak', '2026-10-01'), at('newbreak', '2026-12-05'), at('second1', '2026-12-08')]);
  assert.match(d.reason, /^2 earlier commits .* newbrea, on 2026-12-05/);
});

test('red again after a rerun is never excused, and never blamed either', () => {
  const d = decide({ ...now, attempt: 2 }, [rec({ outcome: 'passed_on_rerun', firstRerun: 'failed' })]);
  assert.match(d.advice, /proves nothing either way.*read the log/); assert.match(d.reason, /attempt 2 .*1 other branch\. The first rerun was red again/);
  assert.equal(verdict([rec({ outcome: 'passed_on_rerun' })], { ...now, attempt: 2 }), 'failed_again');
});

test('a failure without error text cannot be excused', () => {
  assert.equal(verdict([rec({ error: '', outcome: 'passed_on_rerun' })], { ...now, error: '' }), 'no_record');
});

test('a run is only as excusable as its worst test', () => {
  assert.equal(worst([{ verdict: 'seen_before' }, { verdict: 'no_record' }]).verdict, 'no_record');
  assert.equal(worst([]), null);
});

test('a run that is green after a rerun says how to check the first attempt', () => {
  const run = (attempt) => report({ attempt, results: [], unread: [], red: [], answer: null });
  assert.match(run(2), /attempt 2 .*\/attempts\/1/);
  assert.equal(run(1).trim(), 'Nothing failed in this run.');
});

test('a random id in an error does not hide that it is the same failure', () => {
  const e = (id, uuid) => `failed to start container "${id}" in pod ${uuid}: context deadline exceeded`;
  const one = e('6fd34f9bbcd83d6c5156482018d1200666ae4d4144e8ffbbe00c6eedf63d7a78', '3f2b8c1d-9a4e-4b7f-8c21-0d5e6f7a8b9c'); const two = e('502abab24140154a5367e82f65e230c229f3b30f7b50b6f661154c74aca91be2', 'a17c0e5b-1d3f-4e6a-b902-7c8d9e0f1a2b');
  assert.equal(normalise(one), 'failed to start container in pod context deadline exceeded'); assert.equal(normalise(one), normalise(two));
  assert.equal(normalise('le 1.0000000000000216e-05'), 'le e'); // a long decimal number is not an id: records saved before this rule keep their key
  assert.equal(normalise('want deadbeefcafe'), 'want deadbeefcafe'); // letters only: could be a word
});

test('an outside server that did not answer: same rules, words that fit', () => {
  const c = { repo: 'o/r', test: 'Connection to security.ubuntu.com', error: 'address not found' }; const at = (d) => `2026-12-0${d}T00:00:00Z`;
  const mine = { ...c, branch: 'mine', sha: 'cccccccccc', at: at(5) };
  const seen = decide(mine, [{ ...c, branch: 'one', sha: 'aaaaaaaaaa', at: at(4), outcome: 'passed_on_rerun' }]);
  assert.equal(seen.verdict, 'seen_before'); assert.match(seen.reason, /The same connection failed the same way on 1 other branch\. Once, a rerun of the same commit passed\./); assert.match(seen.advice, /Rerun this commit once/);
  const main = decide(mine, ['aaaaaaaaaa', 'bbbbbbbbbb'].map((sha) => ({ ...c, branch: 'main', sha, at: at(4), outcome: 'none' })));
  assert.equal(main.verdict, 'main_broken'); assert.match(main.advice, /outside this repo/); assert.doesNotMatch(main.advice, /update your branch/);
  assert.equal(decide(mine, [{ ...c, test: 'Connection to dl.k8s.io', branch: 'one', sha: 'aaaaaaaaaa', at: at(4), outcome: 'passed_on_rerun' }]).verdict, 'no_record'); // another server proves nothing
});

test('the memory as it was: no later failure, and no rerun result before that rerun had finished', () => {
  const r = { repo: 'o/r', at: '2026-12-01T10:00:00Z', outcome: 'passed_on_rerun', rerunAt: '2026-12-01T12:00:00Z' };
  assert.deepEqual(asOf([r], '2026-12-01T09:00:00Z'), []);
  assert.equal(asOf([r], '2026-12-01T11:00:00Z')[0].outcome, 'none'); assert.equal(asOf([r], '2026-12-01T12:00:00Z')[0].outcome, 'passed_on_rerun');
  const { rerunAt, ...old } = r; assert.equal(asOf([old], '2026-12-01T11:00:00Z')[0].outcome, 'passed_on_rerun'); // saved before the time was kept
});

test('the answer says how often the first rerun passed, not only that one did', () => {
  const at = (i, firstRerun, outcome = 'passed_on_rerun') => rec({ branch: `b${i}`, sha: `s${i}`, outcome, ...(firstRerun && { firstRerun }) });
  const d = decide(now, [at(1, 'passed'), at(2, 'failed'), at(3, 'failed', 'none'), at(4)]);
  assert.equal(d.verdict, 'seen_before'); assert.deepEqual(d.first, { of: 3, passed: 1 }); assert.match(d.reason, /3 times, a rerun of the same commit passed\. Of 3 jobs that were rerun, 1 passed the first time\./);
  assert.match(d.advice, /red again, that proves nothing either way: read the log/);
  assert.doesNotMatch(decide(now, [at(1, 'passed')]).reason, /first/);
});

test('the memory as it was: a red first rerun is known before the later pass', () => {
  const r = { at: '2026-12-01T10:00:00Z', outcome: 'passed_on_rerun', firstRerun: 'failed', firstRerunAt: '2026-12-01T11:00:00Z', rerunAt: '2026-12-01T12:00:00Z' };
  const seen = (h) => asOf([r], `2026-12-01T${h}:30:00Z`).map((x) => [x.outcome, x.firstRerun])[0];
  assert.deepEqual([seen(10), seen(11), seen(12)], [['none', undefined], ['none', 'failed'], ['passed_on_rerun', 'failed']]);
});

test('a failed cleanup follows the same rules and says that the tests passed', () => {
  const c = { repo: 'o/r', test: 'Cleanup after the tests passed', error: 'cannot remove state/sandboxes/shm: Device or resource busy' }; const at = (d) => `2026-12-0${d}T00:00:00Z`;
  const mine = { ...c, branch: 'mine', sha: 'ffffffffff', at: at(5), attempt: 1 };
  const red = { ...c, branch: 'one', sha: 'aaaaaaaaaa', at: at(4), outcome: 'none' };
  const d = decide(mine, [red]); assert.equal(d.verdict, 'seen_unproven'); assert.match(d.reason, /^The tests passed, and the same cleanup failed on 1 other branch/); assert.match(d.advice, /rerun once/); assert.doesNotMatch(d.advice, /ignore/i);
  assert.equal(decide(mine, [{ ...red, outcome: 'passed_on_rerun' }]).verdict, 'seen_before');
  assert.equal(decide(mine, [{ ...red, branch: 'mine' }]).verdict, 'no_record');
});

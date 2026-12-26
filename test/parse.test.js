import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLog } from '../src/parse.js';

const T = '2026-12-24T05:49:04.1234567Z ';
const log = (...l) => l.map((x) => T + x).join('\n');

test('go without -v: the error follows the FAIL line', () => {
  assert.deepEqual(parseLog(log('--- FAIL: TestPort (0.06s)', '    install_test.go:124: install: exit 1 (want 0)', 'FAIL')),
    [{ test: 'TestPort', error: 'install_test.go:124: install: exit 1 (want 0)' }]);
});

test('go with -v: the error comes first, and the next test is never blamed', () => {
  const r = parseLog(log(
    '=== RUN   TestStats', '    stats_test.go:9: start the container', '        	Error Trace:	/src/stats_test.go:12',
    '        	Error:      	Received unexpected error:', '        	            	expected only one stat, but got []', '        	Test:       	TestStats',
    '--- FAIL: TestStats (9.92s)', '=== RUN   TestOther', '    other_test.go:3: got a wrong thing that belongs to TestOther', '--- PASS: TestOther (0.1s)'));
  assert.deepEqual(r, [{ test: 'TestStats', error: 'Received unexpected error: expected only one stat, but got []' }]);
});

test('go: a failure that printed nothing has no error, instead of a neighbour\'s', () => {
  const r = parseLog(log('--- FAIL: TestQuiet (5.62s)', '=== RUN   TestNext', '    main_test.go:897: want this ignored'));
  assert.deepEqual(r, [{ test: 'TestQuiet', error: '' }]);
});

test('go: a parent is dropped when its subtest failed', () => {
  const r = parseLog(log('--- FAIL: TestA (1s)', '    --- FAIL: TestA/sub (1s)', '        a_test.go:4: got 1, want 2'));
  assert.deepEqual(r.map((x) => x.test), ['TestA/sub']);
});

test('vitest: colours are removed and line numbers leave the test name', () => {
  const r = parseLog(log('\x1b[31m FAIL \x1b[39m css.spec.ts:75 > css modules > names', "TypeError: Cannot destructure property 'x' of 'undefined'"));
  assert.deepEqual(r, [{ test: 'css.spec.ts > css modules > names', error: "TypeError: Cannot destructure property 'x' of 'undefined'" }]);
});

test('vitest: a test without an error does not take the next one\'s, but a shared error counts for both', () => {
  const quiet = parseLog(log(' FAIL  a.spec.ts > quiet', '⎯⎯⎯[1/2]⎯', '', ' FAIL  a.spec.ts > loud', 'TypeError: x is undefined'));
  assert.deepEqual(quiet.map((x) => x.error), ['', 'TypeError: x is undefined']);
  const shared = parseLog(log(' FAIL  a.spec.ts > one', ' FAIL  a.spec.ts > two', 'TypeError: x is undefined'));
  assert.deepEqual(shared.map((x) => x.error), ['TypeError: x is undefined', 'TypeError: x is undefined']);
});

test('vitest: a slash in a test name does not make it a parent', () => {
  assert.equal(parseLog(log(' FAIL  a.spec.ts > get', 'Error: one', '', ' FAIL  a.spec.ts > get/all', 'Error: two')).length, 2);
});

test('jest: the file and each test under it', () => {
  const r = parseLog(log('PASS src/ok.test.js', 'FAIL src/sum.test.js (5.2 s)', '  ● Console', '    console.log noise', '  ● sum › adds', '', '    expect(received).toBe(expected)', '', '    Expected: 3', '  ● subtracts', '', '    TypeError: minus is not a function', '', 'Tests:       2 failed, 1 passed'));
  assert.deepEqual(r, [
    { test: 'src/sum.test.js > sum › adds', error: 'expect(received).toBe(expected)' },
    { test: 'src/sum.test.js > subtracts', error: 'TypeError: minus is not a function' }]);
});

test('the ##[error] mark GitHub adds is not part of the error', () => {
  assert.equal(parseLog(log(' FAIL  a.spec.ts > b', '##[error]TypeError: x is undefined'))[0].error, 'TypeError: x is undefined');
});

test('pytest: the summary line has both parts', () => {
  assert.deepEqual(parseLog(log('FAILED tests/test_a.py::test_b - assert 1 == 2')), [{ test: 'tests/test_a.py::test_b', error: 'assert 1 == 2' }]);
});

test('a log without failures gives nothing', () => assert.deepEqual(parseLog(log('ok  pkg 0.1s')), []));

const START = '============================= test session starts =============================';
const end = (n) => `========================= ${n} failed, 3 passed in 0.68s =========================`;
const names = (...l) => parseLog(log(...l)).map((x) => x.test);

test('pytest: a run printed inside a failing test is not this job\'s failure', () => {
  assert.deepEqual(names(START, '--- Captured stdout call ---', START, 'FAILED test_inner.py::test_x - NameError: x', end(1), 'FAILED testing/test_real.py::test_y - Failed: nomatch', end(1)),
    ['testing/test_real.py::test_y']);
});

test('pytest: two runs after each other both count', () => {
  assert.deepEqual(names(START, 'FAILED a.py::test_a - assert 1', end(1), START, 'FAILED b.py::test_b - assert 2', '=== 1 failed in 61.02s (0:01:01) ==='), ['a.py::test_a', 'b.py::test_b']);
});

test('pytest: when starts and ends do not pair up, every name is kept', () => {
  assert.deepEqual(names(START, START, 'FAILED in.py::test_in - x', 'FAILED out.py::test_out - y', end(1)), ['in.py::test_in', 'out.py::test_out']);
  assert.deepEqual(names(START, end(1), 'FAILED out.py::test_out - y', end(1)), ['out.py::test_out']);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLog, logParts, isStatusJob } from '../src/parse.js';
import { keyOf } from '../src/match.js';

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

// The shape of real logs of containerd's critest and Kubernetes' node tests
const GINKGO = ['------------------------------', '• [FAILED] [0.843 seconds]', '[k8s.io] Streaming should support exec [It] with a terminal [Conformance]', 'sigs.k8s.io/cri-tools/pkg/validate/streaming.go:88', '',
  '  Timeline >>', '  STEP: Create container. @ 11/16/26 01:39:18.675', '  [FAILED] in [It] - sigs.k8s.io/cri-tools/pkg/validate/streaming.go:222 @ 11/16/26 01:39:18.791', '  << Timeline', '',
  '  [FAILED] The stdout of exec should contain hello', '  Expected', '      <string>: ', '  to contain substring', '      <string>: hello', '  In [It] at: sigs.k8s.io/cri-tools/pkg/validate/streaming.go:222 @ 11/16/26 01:39:18.791',
  '------------------------------', '• [0.004 seconds]', '[k8s.io] Image Manager should time out', '------------------------------',
  'Summarizing 1 Failure:', '  [FAIL] [k8s.io] Streaming should support exec [It] with a terminal [Conformance]', 'FAIL! -- 116 Passed | 1 Failed | 0 Pending | 25 Skipped', '--- FAIL: TestCRISuite (46.12s)', '    cri_test.go:213: Failed to run tests in parallel: exit status 1'];

test('ginkgo: the failed spec with its message, not the Go test that started them all', () => {
  assert.deepEqual(parseLog(log(...GINKGO)), [{ test: '[k8s.io] Streaming should support exec [It] with a terminal [Conformance]', error: 'The stdout of exec should contain hello Expected <string>: to contain substring <string>: hello' }]);
  assert.deepEqual(parseLog(log(...GINKGO.map((l) => l.replace(/^•/, '+')))).length, 1); // Windows prints a plus
});

test('ginkgo: a spec whose block was not printed is still named, so the job is not half read', () => {
  const r = parseLog(log(...GINKGO.slice(0, 20), 'Summarizing 2 Failures:', '  [FAIL] [k8s.io] Streaming should support exec [It] with a terminal [Conformance]', '  sigs.k8s.io/streaming.go:222', '  [FAIL] [k8s.io] CRI list [It] should list many', '  sigs.k8s.io/list.go:242', '', 'Ran 53 of 66 Specs in 2438.926 seconds'));
  assert.deepEqual(r.map((x) => [x.test, Boolean(x.error)]), [['[k8s.io] Streaming should support exec [It] with a terminal [Conformance]', true], ['[k8s.io] CRI list [It] should list many', false]]);
  assert.deepEqual(parseLog(log('  [FAIL] a line that a test printed itself')), []);
});

test('ginkgo log part: the block of the spec, up to the next one', () => {
  const part = logParts(log(...GINKGO), [GINKGO[2]]).get(GINKGO[2]);
  assert.match(part, /STEP: Create container/); assert.match(part, /should contain hello/); assert.doesNotMatch(part, /Image Manager/);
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

const tap = (n, name, ...info) => [`# Subtest: ${name}`, `not ok ${n} - ${name}`, '  ---', '  duration_ms: 2.1', "  type: 'test'", ...info.map((l) => `  ${l}`), '  ...'];
const AT = "location: '/home/runner/work/app/app/test/restart.test.js:16:1'";
test('node: the test number and line are left out, so the same failure has the same name in every run', () => {
  const read = (n) => parseLog(log(...tap(n, 'resumes after a kill', AT, `error: "ENOENT: no such file, open '/tmp/x-${n}/calls'"`), 'ok 30 - other'));
  assert.deepEqual(read(15), [{ test: 'test/restart.test.js > resumes after a kill', error: "ENOENT: no such file, open '/tmp/x-15/calls'" }]);
  assert.equal(read(20)[0].test, read(15)[0].test);
});

test('node: quotes and blocks of text in the error are read, skipped and todo tests are not failures', () => {
  const error = (...l) => parseLog(log(...tap(1, 'a', AT, ...l)))[0].error;
  assert.equal(error("error: 'it''s late'"), "it's late");
  assert.equal(error('error: |-', '  Expected values to be equal:', '  ', '  1 !== 2', "code: 'X'"), 'Expected values to be equal: 1 !== 2');
  assert.deepEqual(parseLog(log(...tap(1, 'later # TODO', AT, "error: 'x'"))), []);
});

test('node: a subtest is named with its parent, and the parent is not a second failure', () => {
  const inner = tap(1, 'child', AT, "error: 'boom'").map((l) => `    ${l}`);
  const r = parseLog(log('# Subtest: parent', ...inner, '    1..1', 'not ok 1 - parent', '  ---', "  failureType: 'subtestsFailed'", "  error: '1 subtest failed'", '  ...'));
  assert.deepEqual(r, [{ test: 'test/restart.test.js > parent > child', error: 'boom' }]);
});

test('node: the list of failing tests that newer versions print', () => {
  const r = parseLog(log('✖ adds (1.2ms)', 'ℹ fail 1', '✖ failing tests:', '', 'test at test/sum.test.js:4:1', '✖ adds (1.2ms)', '  AssertionError [ERR_ASSERTION]: 1 == 2', '      at TestContext.<anonymous> (file:///x.js:5:10)'));
  assert.deepEqual(r, [{ test: 'test/sum.test.js > adds', error: 'AssertionError [ERR_ASSERTION]: 1 == 2' }]);
});

const LINE = '='.repeat(70); const DASH = '-'.repeat(70);
const unit = (head, ...trace) => parseLog(log(LINE, head, DASH, ...trace, '', DASH, 'Ran 66 tests in 8.924s', '', 'FAILED (failures=1)'));
const TRACE = ['Traceback (most recent call last):', '  File "/home/runner/work/app/app/tests/test_stop.py", line 163, in test_stop', '    self.assertEqual(worker.wait(5), -9)', '    ~~~~~~~~~~~~~~~~^^^^', 'AssertionError: 1 != -9'];
test('unittest: the line of code is part of the error, because two different numbers alone say nothing', () => {
  const want = [{ test: 'test_stop.StopTest.test_stop', error: 'AssertionError: 1 != -9 in self.assertEqual(worker.wait(5), -9)' }];
  assert.deepEqual(unit('FAIL: test_stop (test_stop.StopTest.test_stop)', ...TRACE), want);
  assert.deepEqual(unit('FAIL: test_stop (test_stop.StopTest)', ...TRACE), want, 'Python before 3.11');
});

test('unittest: the last error of a chain counts, and a line that only looks like a failure does not', () => {
  const r = unit('ERROR: test_b (m.C.test_b)', 'Traceback (most recent call last):', '  File "a.py", line 1, in f', '    one()', 'KeyError: 1', '', 'During handling of the above exception, another exception occurred:', '', 'Traceback (most recent call last):', '  File "a.py", line 9, in g', '    two()', 'ValueError: bad');
  assert.deepEqual(r, [{ test: 'm.C.test_b', error: 'ValueError: bad in two()' }]);
  assert.deepEqual(parseLog(log('FAIL: something (else)', 'boom')), []);
});

const partOf = (test, ...l) => logParts(log(...l), [test]).get(test);

test('log part, go with -v: only what this test printed, without the tests that ran beside it', () => {
  const p = partOf('TestA', '=== RUN   TestA', 'reading an empty file', '=== PAUSE TestA', '=== RUN   TestB', 'not mine', '=== CONT  TestA', '    a_test.go:4: got 1, want 2', '--- FAIL: TestA (1s)', '    detail', '=== RUN   TestC', 'not mine');
  assert.match(p, /reading an empty file[^]*got 1, want 2[^]*--- FAIL: TestA[^]*detail/);
  assert.doesNotMatch(p, /not mine/);
});

test('log part, go without -v: long output after the FAIL line is kept', () => {
  assert.match(partOf('TestA', '--- FAIL: TestA (1s)', ...Array(100).fill('    log line'), '    Error: the last word', 'FAIL'), /the last word/);
});

test('log part: a very long one keeps its start and its end, and says what is missing', () => {
  const p = partOf('TestA', '=== RUN   TestA', 'first words', ...Array(2000).fill('x'.repeat(50)), 'last words', '--- FAIL: TestA (1s)');
  assert.ok(p.length < 25_000);
  assert.match(p, /first words[^]*\[\d+ lines left out\][^]*last words/);
});

test('log part: the block of a JavaScript or Python test', () => {
  assert.match(partOf('a.spec.ts > get', ' FAIL  a.spec.ts:7 > get', 'Error: one', ' ❯ a.spec.ts:9:1', ' FAIL  a.spec.ts > put', 'Error: two'), /Error: one[^]*❯/);
  const py = partOf('tests/test_a.py::test_b', 'tests/test_a.py::test_b FAILED', '____________ test_b ____________', '    def test_b():', 'E   assert 1 == 2', '____________ test_c ____________', 'E   not mine', 'FAILED tests/test_a.py::test_b - assert 1 == 2');
  assert.match(py, /def test_b[^]*assert 1 == 2/);
  assert.doesNotMatch(py, /not mine/);
});

const SPEC = ['▶ login', '  ✖ rejects (5.62ms)', '✖ login (6.3ms)', '▶ signup', '  ✖ rejects (0.26ms)', '✖ signup (0.3ms)', '✖ failing tests:', '',
  'test at a.test.js:3:23', '✖ rejects (5.62ms)', '  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:', '  ', '    assert.ok(enabled)', '  ', '      at Test.run (node:internal)', '',
  'test at a.test.js:4:24', '✖ rejects (0.26ms)', '  AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value:', '  ', '    assert.ok(tokenValid)', '  ', '      at Test.run (node:internal)'];

test('node list: the suite and the failed assertion keep two failures apart', () => {
  assert.deepEqual(parseLog(log(...SPEC)), [
    { test: 'a.test.js > login > rejects', error: 'AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value: assert.ok(enabled)' },
    { test: 'a.test.js > signup > rejects', error: 'AssertionError [ERR_ASSERTION]: The expression evaluated to a falsy value: assert.ok(tokenValid)' }]);
  const p = partOf('a.test.js > signup > rejects', ...SPEC);
  assert.match(p, /tokenValid/);
  assert.doesNotMatch(p, /enabled/);
});

test('a line that only looks like a subtest does not stop the reader', () => {
  assert.equal(parseLog(log('  # Subtest: odd', '            # Subtest: too deep', '--- FAIL: TestA (1s)', '    a_test.go:4: got 1, want 2')).length, 1);
});

test('log part: tests with the same last name in other files or classes are not mixed up', () => {
  const js = [' FAIL  a.spec.ts > s > get', 'Error: one', ' FAIL  b.spec.ts > s > get', 'Error: two'];
  assert.match(partOf('b.spec.ts > s > get', ...js), /two/);
  assert.doesNotMatch(partOf('b.spec.ts > s > get', ...js), /one/);
  const py = ['______ TestA.test_get ______', 'tests/x.py:3: one', '______ TestB.test_get ______', 'tests/x.py:9: two', '______ TestB.test_get ______', 'tests/y.py:9: three'];
  assert.match(partOf('tests/x.py::TestB::test_get', ...py), /two/);
  assert.match(partOf('tests/y.py::TestB::test_get', ...py), /three/);
});

const job = (script, env = [], after = []) => log('Complete job name: CI gate', `##[group]Run ${script[0]}`, ...script, 'shell: /usr/bin/bash -e {0}', ...env, '##[endgroup]', ...after, '##[error]Process completed with exit code 1.', 'Cleaning up orphan processes');
const GATE = ['echo "Results: $RESULTS"', 'case " $RESULTS " in', "  *' failure '* | *' cancelled '*) exit 1 ;;", 'esac'];

test('a job that only repeats that another job failed is recognised', () => {
  assert.equal(isStatusJob(job(GATE, ['env:', '  RESULTS: success failure success skipped'], ['Results: success failure success skipped'])), true);
  assert.equal(isStatusJob(job(['exit 1'])), true);
});

test('a job that did any work of its own is never a status job', () => {
  assert.equal(isStatusJob(job(['make test'])), false);
  assert.equal(isStatusJob(job(['make lint', 'exit 1'])), false);
  assert.equal(isStatusJob(job(['exit 1'], [], ['error: something broke'])), false);
  assert.equal(isStatusJob(job([...GATE, 'make lint'], ['env:', '  RESULTS: success failure'], ['Results: success failure'])), false);
  assert.equal(isStatusJob(job(GATE, ['env:', '  RESULTS: success skipped'], ['Results: success skipped'])), false);
  assert.equal(isStatusJob(log('##[group]Run actions/checkout@v4', '##[endgroup]') + '\n' + job(['exit 1'])), false);
  assert.equal(isStatusJob(''), false);
});

const STOP = '##[error]Process completed with exit code 100.';
const apt = (host, file = 'gperf_3.1-1build1_amd64.deb') => `E: Failed to fetch https://security.ubuntu.com/ubuntu/pool/universe/g/gperf/${file}  Temporary failure resolving '${host}'`;

test('no connection: the address and the problem are named when a job died before any test', () => {
  const seen = (...l) => parseLog(log(...l, STOP)).map((x) => `${x.test}: ${x.error}`);
  assert.deepEqual(seen('Get:1 http://azure.archive.ubuntu.com noble InRelease', apt('azure.archive.ubuntu.com'), 'E: Unable to fetch some archives, maybe run apt-get update or try with --fix-missing?'), ['Connection to azure.archive.ubuntu.com: address not found']);
  assert.deepEqual(seen('curl: (28) Failed to connect to dl.k8s.io port 443 after 130 ms: Connection timed out'), ['Connection to dl.k8s.io: no answer in time']);
  assert.deepEqual(seen('curl: (6) Could not resolve host: github.com'), ['Connection to github.com: address not found']);
  assert.deepEqual(seen('go: github.com/a/b@v1.0.0: Get "https://proxy.golang.org/github.com/a/b/@v/v1.0.0.mod": net/http: TLS handshake timeout'), ['Connection to proxy.golang.org: no answer in time']);
  assert.deepEqual(seen('npm error network request to https://registry.npmjs.org/vite failed, reason: getaddrinfo EAI_AGAIN registry.npmjs.org'), ['Connection to registry.npmjs.org: address not found']);
  assert.deepEqual(seen('fatal: unable to access \'https://github.com/a/b/\': The requested URL returned error: 503'), ['Connection to github.com: the server had an error']);
});

test('no connection: what could be the author\'s own break is never called a connection failure', () => {
  const none = (...l) => assert.deepEqual(parseLog(log(...l, STOP)), []);
  none('E: Failed to fetch http://security.ubuntu.com/ubuntu/pool/main/t/tiff/libtiff5_amd64.deb  404  Not Found [IP: 91.189.91.82 80]');
  none('E: Failed to fetch http://security.ubuntu.com/dists/Packages.gz  File has unexpected size (4524560 != 4524556). Mirror sync in progress?');
  none('Error: ERR_PNPM_BROKEN_LOCKFILE', 'pnpm install --no-runtime exited with status 1');
  none('curl: (22) The requested URL returned error: 404'); none('fatal: unable to access \'https://github.com/a/b/\': The requested URL returned error: 403');
  none('curl: (7) Failed to connect to localhost port 8080 after 0 ms: Connection refused'); none('dial tcp 127.0.0.1:2379: connect: connection refused'); none('Get "http://10.0.0.4:80/": dial tcp 10.0.0.4:80: i/o timeout');
  none(`W: ${apt('security.ubuntu.com').slice(3)}`); // only a warning: apt went on with an old copy
  none(apt('security.ubuntu.com'), ...Array(130).fill('compiling'), 'src/main.go:4: undefined: x'); // long before the end, so it was tried again and is not the reason
  none(apt('security.ubuntu.com'), 'src/main.go:4:2: undefined: x'); none('curl: (6) Could not resolve host: github.com', 'src/a.ts(3,5): error TS2304: Cannot find name \'x\'.'); // a compiler error came later
});

test('no connection: a failed test counts, and a connection problem beside it does not add a second failure', () => {
  assert.deepEqual(parseLog(log('curl: (6) Could not resolve host: github.com', '--- FAIL: TestPort (0.06s)', '    install_test.go:124: exit 1 (want 0)', STOP)).map((x) => x.test), ['TestPort']);
});

test('vitest: an error outside any test is named by its file, and a crash that hides the failed test is not', () => {
  const r = parseLog(log('⎯⎯⎯⎯⎯⎯ Unhandled Errors ⎯⎯⎯⎯⎯⎯', '', 'Vitest caught 1 unhandled error during the test run.', '⎯⎯⎯⎯ Unhandled Rejection ⎯⎯⎯⎯⎯', '     Errors  1 error', 'Error: statement has been finalized', ' ❯ get src/server/db.ts:870:24',
    'Serialized Error: { code: \'ERR_INVALID_STATE\' }', 'This error originated in "test/workshops.test.ts" test file. It doesn\'t mean the error was thrown inside the file itself, but while it was running.', STOP));
  assert.deepEqual(r, [{ test: 'test/workshops.test.ts > error outside a test', error: 'Error: statement has been finalized' }]);
  assert.deepEqual(parseLog(log('⎯⎯⎯⎯⎯⎯⎯ Failed Tests 1 ⎯⎯⎯⎯⎯⎯⎯', '', '⎯⎯⎯⎯⎯⎯ Unhandled Error ⎯⎯⎯⎯⎯⎯⎯', 'TypeError: Map.groupBy is not a function', ' ❯ formatErrorAttempts node_modules/vitest/dist/cli-api.js:9184:17', STOP)), []);
});

test('node: a file that crashed has no error text, so two different crashes never match', () => {
  assert.deepEqual(parseLog(log(...tap(1, 'test/a.test.js', AT, "error: 'test failed'"))).map((f) => f.error), ['']);
  const spec = parseLog(log('✖ failing tests:', '', 'test at test/a.test.js:1:1', '✖ test/a.test.js (32.7ms)', "  'test failed'"));
  assert.deepEqual(spec, [{ test: 'test/a.test.js > test/a.test.js', error: '' }]); // still counted as a failure
});

const TMP = '/home/runner/work/containerd/containerd/tmp.'; const ID = '9e0f8f3a1b2c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d6';
const busy = (tmp, id, rest = 'state/io.containerd.grpc.v1.cri/sandboxes', last = '/shm') => `rm: cannot remove '${TMP}${tmp}/${rest}/${id}${last}': Device or resource busy`;
const suite = (...end) => ['Ran 102 of 169 Specs in 396.879 seconds', 'SUCCESS! -- 102 Passed | 0 Failed | 0 Pending | 67 Skipped', '', 'Ginkgo ran 1 suite in 6m36.910437101s', 'Test Suite Passed', 'PASS', ...end, '##[error]Process completed with exit code 1.'].map((l) => `2027-01-01T05:05:20.3384214Z ${l}`).join('\n');

test('a job whose tests all passed and whose cleanup then failed is named, and random names do not matter', () => {
  const a = parseLog(suite(busy('9Zo5CHh8s4', ID), busy('9Zo5CHh8s4', ID, 'state/io.containerd.runtime.v2.task/k8s.io', '/rootfs'))); const b = parseLog(suite(busy('SR7dVtpsc3', ID.replace('9e0f', 'fe69'))));
  assert.deepEqual(a, [{ test: 'Cleanup after the tests passed', error: `cannot remove state/io.containerd.grpc.v1.cri/sandboxes/${ID}/shm: Device or resource busy` }]);
  assert.equal(keyOf({ repo: 'o/r', ...a[0] }), keyOf({ repo: 'o/r', ...b[0] }));
  const other = parseLog(suite(busy('SR7dVtpsc3', ID, 'state/io.containerd.runtime.v2.task/k8s.io', '/rootfs'))); // something else was left behind
  assert.notEqual(keyOf({ repo: 'o/r', ...a[0] }), keyOf({ repo: 'o/r', ...other[0] }));
});

test('a cleanup problem never hides a failed test or another error', () => {
  const bad = busy('9Zo5CHh8s4', ID);
  assert.deepEqual(parseLog(suite(bad).replace('SUCCESS! -- 102 Passed | 0 Failed', 'FAIL! -- 101 Passed | 1 Failed').replace('Test Suite Passed', 'Test Suite Failed').replace('Z PASS', 'Z FAIL')), []);
  assert.deepEqual(parseLog(suite(bad).replace('102 Passed | 0 Failed', '101 Passed | 1 Failed')), []);
  assert.deepEqual(parseLog(suite('make: *** [Makefile:12: lint] Error 1', bad)), []); // something else went wrong before the cleanup
  assert.deepEqual(parseLog(suite(bad, 'panic: runtime error')), []); // and after it
  assert.deepEqual(parseLog(suite()), []);
  assert.deepEqual(parseLog(suite(bad).replace('SUCCESS! -- 102 Passed | 0 Failed | 0 Pending | 67 Skipped', '')), []); // no word that the tests passed
  assert.deepEqual(parseLog(suite(`--- FAIL: TestReal (0.06s)`, `    real_test.go:12: what went wrong`, 'FAIL', bad)).map((t) => t.test), ['TestReal']);
  assert.deepEqual(parseLog(suite(bad).replace('Ran 102 of', 'FAIL! -- 3 Passed | 2 Failed | 0 Pending | 0 Skipped\n2027-01-01T05:05:20Z Ran 102 of')), []); // another suite failed earlier
  assert.deepEqual(parseLog(suite("rm: cannot remove '/home/runner/work/o/r/build/out': No such file or directory")), []); // a wrong path in a script is the author's
});

test('the saved log part of a cleanup failure holds what was left behind', () => {
  const log = suite(busy('9Zo5CHh8s4', ID)); assert.match(logParts(log, ['Cleanup after the tests passed']).get('Cleanup after the tests passed'), /cannot remove .*shm/);
});

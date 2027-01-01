// Finds failed tests and their error in a CI log. Knows Go, Ginkgo, Vitest, Jest, Node's own test runner, pytest and unittest. Runs in the browser too.
import { normalise } from './match.js';

const GO_FAIL = /^\s*--- FAIL: (\S+)/;
const GO_SUM = /^=== FAIL: \S+ (\S+)/; // gotestsum's summary
const GO_MARK = /^\s*(?:=== (?:RUN|CONT|NAME|PAUSE|FAIL:)|--- (?:PASS|FAIL|SKIP):|(?:FAIL|ok|PASS)\b)/;
const JS_FAIL = /^\s*FAIL\s+(\S.*? > .+?)\s*$/;
const JEST_FILE = /^\s*FAIL\s+(?!.* > )(?:\S+ )?(\S+\.[cm]?[jt]sx?)(?:\s+\([\d.]+ m?s\))?\s*$/;
const JEST_TEST = /^\s*● (?!Console$)(\S.*?)\s*$/;
const PY_FAIL = /^FAILED (\S+::\S+)(?: - (.+))?$/;
const PY_START = /^=+ test session starts.* =+$/;
const PY_END = /^=+ .*\b(?:passed|failed|errors?|skipped|deselected|xfailed|xpassed|warnings?|no tests ran)\b.* in [\d.]+s(?: \([\d:]+\))? =+$/;
const TAP_FAIL = /^( *)not ok \d+ - (.+?)\s*$/;
const TAP_NAME = /^( *)# Subtest: (.+?)\s*$/;
const SPEC_FILE = /^\s*test at (.+?):\d+:\d+\s*$/;
const UNIT_FAIL = /^(?:FAIL|ERROR): (\S+) \((\S+)\)(.*)$/;
const SPEC_FAIL = /^\S \[(?:FAILED|PANICKED|TIMEDOUT)\] \[[\d.]+ seconds\]$/;
const SPEC_END = /^-{30}$/;
const BLOCK = /^_{3,} .* _{3,}$|^={20,}|^\s*FAIL\s|^\s*● |^\s*test at .+:\d+:\d+\s*$|^\s*(?:not )?ok \d+ - |^Ran \d+ tests? in /; // where another test's block starts
const TELLS = /Error:|error|expected|want|got|panic|Timeout|timed out|_test\.go:\d+: \S/;
const NOISE = /^(?:Error Trace:|Test:|=== |--- |⎯)/;
const SKIP = new Set(['TestMain', 'Test', 'TestCRISuite']);

export function clean(log) {
  return String(log)
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .split(/\r?\n/)
    .map((l) => l.replace(/^\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/, '').replace(/^##\[error\]/, ''));
}

const tidy = (s) => s.replace(/\s+/g, ' ').trim().slice(0, 300);

/** The first line that says what went wrong, plus the next one when it ends in a colon. */
function firstError(lines) {
  const l = lines.map((x) => x.trim()).filter((x) => x && !NOISE.test(x));
  const i = l.findIndex((x) => TELLS.test(x) && normalise(x));
  if (i < 0) return '';
  return tidy(l[i].endsWith(':') && l[i + 1] ? `${l[i]} ${l[i + 1]}` : l[i]);
}

/** testify prints "Error: ..." then "Test: <name>", so the error belongs to the name that follows it. */
function testifyErrors(lines) {
  const out = new Map();
  let start = -1;
  lines.forEach((line, i) => {
    if (/^\s*Error:\s/.test(line)) start = i;
    const name = line.match(/^\s*Test:\s+(\S+)/)?.[1];
    if (!name || start < 0) return;
    const text = lines.slice(start, i).filter((l) => !/^\s*Error Trace:/.test(l)).slice(0, 4).join(' ').replace(/^\s*Error:/, '');
    if (!out.has(name)) out.set(name, tidy(text));
    start = -1;
  });
  return out;
}

/**
 * Go prints a test's output before its "--- FAIL" line with -v, and after it without -v.
 * Either way the output stops at the next marker, so text from another test is never used.
 */
function goErrors(lines) {
  const testify = testifyErrors(lines);
  const said = new Map(); // with -v: what each test printed, by the marker it was printed under
  const failed = new Map();
  let now = null;
  lines.forEach((line, i) => {
    const mark = line.match(/^\s*=== (?:RUN|CONT|NAME)\s+(\S+)/);
    if (mark) now = mark[1];
    else if (GO_MARK.test(line)) now = null;
    else if (now) (said.get(now) ?? said.set(now, []).get(now)).push(line);

    const name = line.match(GO_FAIL)?.[1] ?? line.match(GO_SUM)?.[1];
    if (!name) return;
    let end = i + 1;
    while (end < lines.length && end < i + 40 && !GO_MARK.test(lines[end])) end++;
    const after = firstError(lines.slice(i + 1, end));
    if (!failed.get(name)) failed.set(name, after);
  });
  // With -v only the test's last words count: earlier lines are usually plain logging.
  const last = (name) => firstError((said.get(name) ?? []).filter((l) => /_test\.go:\d+: \S/.test(l)).slice(-1));
  for (const [name, after] of failed) failed.set(name, testify.get(name) || after || last(name));
  return failed;
}

/** Line numbers move when a file is edited, so they are not part of a test's name. */
const jsName = (n) => n.replace(/(\.[cm]?[jt]sx?):\d+(?::\d+)?/g, '$1').replace(/\s+/g, ' ');

/** Vitest: "FAIL file > test", then the error. Tests that share one error are listed on lines right after each other. */
function vitestErrors(lines, at = new Map()) {
  const found = new Map();
  lines.forEach((line, i) => {
    const name = line.match(JS_FAIL)?.[1];
    if (!name || found.get(jsName(name))) return;
    let from = i + 1;
    while (JS_FAIL.test(lines[from] ?? '')) from++;
    let end = from;
    while (end < lines.length && end < from + 15 && !JS_FAIL.test(lines[end])) end++;
    found.set(jsName(name), firstError(lines.slice(from, end))); at.set(jsName(name), i);
  });
  return found;
}

/** Vitest: an error that no test caught. It fails the run although every test passed. Without the line that names a file, a failed test may be hidden behind it, so nothing is claimed. */
function vitestLoose(lines, at = new Map()) {
  const found = new Map(); let head = -1;
  lines.forEach((line, i) => {
    if (/^⎯+ (?:Unhandled Rejection|Uncaught Exception|Unhandled Error) ⎯+$/.test(line.trim())) head = i;
    const file = line.match(/^This error originated in "(.+?)" test file\./)?.[1];
    if (!file || head < 0) return;
    const said = lines.slice(head, i).find((l) => /^\w*Error: \S/.test(l));
    const name = `${inRepo(file)} > error outside a test`;
    if (said && !found.has(name)) { found.set(name, tidy(said)); at.set(name, head); }
    head = -1;
  });
  return found;
}

/** Jest: "FAIL file", then one "● suite › test" block for each failed test. */
function jestErrors(lines, at = new Map()) {
  const found = new Map();
  let file = null;
  lines.forEach((line, i) => {
    file = line.match(JEST_FILE)?.[1] ?? (/^\s*(?:PASS\s|FAIL\s|Tests:\s)/.test(line) ? null : file);
    const name = file && line.match(JEST_TEST)?.[1];
    if (!name || found.get(`${file} > ${name}`)) return;
    let end = i + 1;
    while (end < lines.length && end < i + 16 && !JEST_TEST.test(lines[end]) && !JEST_FILE.test(lines[end])) end++;
    found.set(`${file} > ${name}`, firstError(lines.slice(i + 1, end))); at.set(`${file} > ${name}`, i);
  });
  return found;
}

/**
 * Ginkgo: a line with the time, the full name of the spec, then what it did, and "[FAILED] message" near the end.
 * The summary names every failed spec, so one whose block is missing is still counted, without an error.
 */
function ginkgoErrors(lines, at = new Map()) {
  const found = new Map(); let summary = false;
  lines.forEach((line, i) => {
    if (/^Summarizing \d+ Failures?:$/.test(line)) summary = true; else if (/^Ran \d+ of \d+ Specs? in /.test(line)) summary = false;
    const listed = summary && line.match(/^  \[(?:FAIL|PANICKED!|TIMEDOUT)\] (.+?)\s*$/)?.[1];
    if (listed && !found.has(listed)) found.set(listed, '');
    if (!SPEC_FAIL.test(line) || !lines[i + 1]?.trim()) return;
    const block = lines.slice(i, specEnd(lines, i)); const name = lines[i + 1].trim();
    const from = block.findLastIndex((l) => /^  \[(?:FAILED|PANICKED|TIMEDOUT)\] (?!in \[)/.test(l));
    const stop = block.findIndex((l, n) => n > from && /^  In \[/.test(l));
    if (!found.get(name)) { found.set(name, from < 0 ? '' : tidy(block.slice(from, stop < 0 ? from + 5 : Math.min(stop, from + 5)).join(' ').replace(/^\s*\[\w+\] /, ''))); at.set(name, i); }
  });
  return found;
}
function specEnd(lines, start) {
  let end = start + 1;
  while (end < lines.length && !SPEC_END.test(lines[end])) end++;
  return end;
}

/**
 * pytest: one summary line for each failed test. A test can run pytest itself and print that whole run, so a line inside
 * an inner run is not a failure of this job. When the starts and ends do not pair up, every name is kept.
 */
function pytestErrors(lines) {
  const found = [];
  let depth = 0; let paired = true;
  for (const line of lines) {
    if (PY_START.test(line)) depth++;
    else if (PY_END.test(line)) { if (--depth < 0) paired = false; }
    const m = line.match(PY_FAIL);
    if (m) found.push({ inner: depth > 1, test: m[1], error: tidy(m[2] ?? '') });
  }
  const outer = found.filter((f) => !f.inner);
  return new Map((paired && depth === 0 && outer.length ? outer : found).map((f) => [f.test, f.error]));
}

/** The path inside the repo. GitHub checks a repo out under work/<repo>/<repo>, or D:\\a\\<repo>\\<repo> on Windows. */
const inRepo = (path) => path.replace(/\\+/g, '/').replace(/^(?:file:\/\/)?(?:.*\/work|[A-Za-z]:\/a)\/([^/]+)\/\1\//, '');

/** An assertion says what failed after a general first line: "The expression evaluated to a falsy value:", then "assert.ok(ready)". Without that, two different failures look the same. */
function wholeError(lines) {
  const said = lines.map((l) => l.trim()).filter((l) => l && l !== '+ actual - expected');
  const stack = said.findIndex((l) => /^at /.test(l));
  return tidy(said[0]?.endsWith(':') ? said.slice(0, stack < 0 ? 5 : Math.min(stack, 5)).join(' ') : said[0] ?? '');
}

/** The list of failing tests leaves out the suites. The tree printed above it has them, and the same line for the test. */
function suitesOf(lines, line) {
  const deep = (l) => l.search(/\S/); const suites = [];
  let i = lines.findIndex((l) => l.trim() === line);
  for (let depth = deep(lines[i]); i >= 0 && depth > 0; i--) {
    const suite = lines[i].match(/^\s*▶ (.+?)\s*$/)?.[1];
    if (suite && deep(lines[i]) < depth) { suites.unshift(suite); depth = deep(lines[i]); }
  }
  return suites;
}

/** Reads `error:` from the details under a failed TAP test: plain, quoted, or a block of lines. */
/** Node says only "test failed" when a whole file crashed. Two different crashes would look the same, so it is no error text and never matches. */
const vague = (error) => (/^'?test failed'?$/.test(error) ? '' : error);
function tapError(lines) {
  const i = lines.findIndex((l) => /^\s*error: /.test(l));
  if (i < 0) return '';
  const text = lines[i].replace(/^\s*error: /, '').trim();
  if (/^[|>][-+]?$/.test(text)) {
    const depth = lines[i].search(/\S/); const block = [];
    for (const l of lines.slice(i + 1)) { if (l.trim() && l.search(/\S/) <= depth) break; if (l.trim()) block.push(l.trim()); }
    return wholeError(block);
  }
  return tidy(/^'.*'$/.test(text) ? text.slice(1, -1).replaceAll("''", "'") : /^".*"$/.test(text) ? text.slice(1, -1).replace(/\\(["\\])/g, '$1') : text);
}

/** Node's test runner. It prints TAP or, in newer versions, a list called "failing tests" at the end. The number changes from run to run. */
function nodeErrors(lines, at = new Map()) {
  const found = new Map(); const parents = [];
  lines.forEach((line, i) => {
    const open = line.match(TAP_NAME);
    if (open) { const d = open[1].length / 4; if (Number.isInteger(d) && d <= parents.length) { parents.length = d; parents[d] = open[2]; } return; }
    const m = line.match(TAP_FAIL);
    if (m && /^\s*---\s*$/.test(lines[i + 1] ?? '') && !/ # (?:SKIP|TODO)\b/i.test(m[2])) {
      let end = i + 2;
      while (end < lines.length && end < i + 80 && !/^\s*\.\.\.\s*$/.test(lines[end])) end++;
      const info = lines.slice(i + 2, end);
      if (info.some((l) => /failureType: 'subtestsFailed'/.test(l))) return; // the subtest is reported on its own
      const file = info.map((l) => l.match(/^\s*location: '(.+?):\d+:\d+'/)?.[1]).find(Boolean);
      const id = [file && inRepo(file), ...parents.slice(0, m[1].length / 4), m[2]].filter(Boolean).join(' > ');
      found.set(id, vague(tapError(info))); at.set(id, i);
      return;
    }
    const file = line.match(SPEC_FILE)?.[1]; const name = file && lines[i + 1]?.match(/^\s*✖ (.+?) \([\d.]+ms\)\s*$/)?.[1];
    if (!name) return;
    let end = i + 2;
    while (end < lines.length && end < i + 20 && !SPEC_FILE.test(lines[end])) end++;
    const id = [inRepo(file), ...suitesOf(lines, lines[i + 1].trim()), name].join(' > ');
    found.set(id, vague(wholeError(lines.slice(i + 2, end)))); at.set(id, i);
  });
  return found;
}

/**
 * Python's unittest: a line of "=", then "FAIL: name (place)", then the traceback. "AssertionError: 1 != 2" says little once
 * the numbers are gone, so the line of code that failed is part of the error.
 */
function unittestErrors(lines, at = new Map()) {
  const found = new Map();
  lines.forEach((line, i) => {
    const m = /^={70}$/.test(lines[i - 1] ?? '') && line.match(UNIT_FAIL);
    if (!m) return;
    let end = i + 1;
    while (end < lines.length && !/^={70}$/.test(lines[end]) && !/^Ran \d+ tests? in /.test(lines[end])) end++;
    const block = lines.slice(i + 1, end); const trace = block.findLastIndex((l) => /^Traceback \(most recent call last\):/.test(l));
    const stop = trace < 0 ? -1 : block.findIndex((l, n) => n > trace && /^\S/.test(l));
    const file = stop < 0 ? -1 : block.findLastIndex((l, n) => n > trace && n < stop && /^  File "/.test(l));
    const code = file < 0 ? '' : block[file + 1]?.trim() ?? '';
    const place = m[2] === m[1] || m[2].endsWith(`.${m[1]}`) ? m[2] : `${m[2]}.${m[1]}`; // Python before 3.11 leaves the test's name out
    at.set(place + m[3], i);
    found.set(place + m[3], stop < 0 ? '' : tidy(`${block[stop]}${code && !/^File "/.test(code) ? ` in ${code}` : ''}`));
  });
  return found;
}

const HOST = "((?:[a-z0-9-]+\\.)+[a-z]{2,})(?=[/:'\"\\s,]|$)"; // a name with a dot: never localhost, never a number such as 10.0.0.4
const PROBLEMS = [
  ['address not found', /temporary failure resolving|could not resolve|no such host|ENOTFOUND|EAI_AGAIN|server misbehaving/i],
  ['no answer in time', /timed? ?out|ETIMEDOUT/i],
  ['the connection broke', /connection (?:was )?reset|ECONNRESET|connection refused|ECONNREFUSED|unexpected EOF|early EOF|socket hang up|network is unreachable/i],
  ['the server had an error', /(?:returned error:|status(?: code)?:?|HTTP\/[\d.]+"?|HTTP) 5\d\d\b|\b50[234] (?:Bad Gateway|Service (?:Temporarily )?Unavailable|Gateway Time-?out)/i],
];
/** Lines that programs print when a download failed for good: apt, curl, git, Go, npm and Docker. The address that did not answer is in the named place. */
const DOWNLOADS = [
  new RegExp(`^(?:E|Err): .*(?:resolving|connect to) '?${HOST}`, 'i'), new RegExp(`^E: Failed to fetch https?://${HOST}`, 'i'),
  new RegExp(`^curl: \\(\\d+\\) .*(?:host:|connect to|connection to) ${HOST}`, 'i'), new RegExp(`^fatal: unable to access 'https?://${HOST}`, 'i'),
  new RegExp(`\\b(?:Get|Head|Post) "?https?://${HOST}`), new RegExp(`\\bdial tcp: lookup ${HOST}`), new RegExp(`^(?:npm (?:error|ERR!)|ERR_PNPM\\w*|\\[?ERR_PNPM\\w*\\]?|WARN) .*https?://${HOST}`),
];
const COMPILER = /^\S+\.\w+[:(]\d+[:,]\d+\)?:? |^# \S+\/\S+$|undefined: \w/; // the code itself did not build

/**
 * A job that died before any test because an outside server did not answer. Only from the last lines before the job stopped, and only for problems
 * that a change in the repo cannot cause on its own: "404", "403", a wrong checksum or a broken lockfile are not here, because those can be the author's.
 */
function connectionErrors(lines, at = new Map()) {
  const stop = lines.findIndex((l) => /^Process completed with exit code [1-9]/.test(l)); const end = stop < 0 ? lines.length : stop;
  for (let i = end - 1; i >= Math.max(0, end - 120); i--) {
    const line = lines[i].trim();
    if (COMPILER.test(line)) break;
    const host = DOWNLOADS.map((r) => line.match(r)?.[1]).find(Boolean); const problem = host && PROBLEMS.find(([, r]) => r.test(line))?.[0];
    if (!problem) continue;
    const name = `Connection to ${host.toLowerCase()}`; at.set(name, i);
    return new Map([[name, problem]]);
  }
  return new Map();
}

const LEFT = /^rm: cannot remove '([^']+)': (Device or resource busy|Directory not empty)$/;
/**
 * A Ginkgo job that went red although every test passed, because deleting its temp folder failed afterwards. Strict on purpose: the suite says "0 Failed" and "PASS",
 * nothing but "cannot remove" stands between that and the end of the job, and only the two problems that mean "something still uses it". Other programs are not known yet.
 */
function cleanupErrors(lines, at = new Map()) {
  const stop = lines.findIndex((l) => /^Process completed with exit code [1-9]/.test(l)); let i = stop;
  while (i > 0 && (LEFT.test(lines[i - 1]) || !lines[i - 1].trim())) i--;
  while (i < stop && !lines[i].trim()) i++;
  const done = lines.slice(0, Math.max(0, i)).findLastIndex((l) => l.trim());
  if (stop < 0 || i >= stop || lines[done] !== 'PASS' || !lines.slice(Math.max(0, done - 12), done).some((l) => /^SUCCESS! -- \d+ Passed \| 0 Failed\b/.test(l))) return new Map();
  if (lines.slice(0, stop).some((l) => /^FAIL! -- |^Test Suite Failed|^FAIL\b/.test(l))) return new Map(); // another suite of this job failed
  const [, path, problem] = lines[i].match(LEFT); const name = 'Cleanup after the tests passed'; at.set(name, i);
  return new Map([[name, tidy(`cannot remove ${path.replace(/^.*\/tmp\.\w+\//, '').replace(/^\//, '')}: ${problem}`)]]);
}

/** @returns {{test:string,error:string}[]} parent Go tests are dropped when a subtest failed. */
export function parseLog(log) {
  const lines = clean(log);
  const go = goErrors(lines); const specs = ginkgoErrors(lines);
  const names = [...go.keys()];
  for (const n of names) if (SKIP.has(n) || names.some((k) => k.startsWith(`${n}/`))) go.delete(n);
  const tests = [...go, ...specs, ...vitestErrors(lines), ...vitestLoose(lines), ...jestErrors(lines), ...nodeErrors(lines), ...pytestErrors(lines), ...unittestErrors(lines)];
  return (tests.length ? tests : [...connectionErrors(lines), ...cleanupErrors(lines)]).map(([test, error]) => ({ test, error }));
}

const PART = 24_000; // characters. Long enough for every real case we looked at, short enough for an agent to read
const cutLine = (l) => (l.length > 1000 ? `${l.slice(0, 1000)} [line cut]` : l);

/** Keeps the start and more of the end, because a test's last words matter most. */
function fit(lines) {
  const all = lines.map(cutLine);
  if (all.join('\n').length <= PART) return all.join('\n').trimEnd();
  const take = (list, room) => { let n = 0; while (n < list.length && (room -= list[n].length + 1) >= 0) n++; return n; };
  const head = take(all, PART / 3); const tail = take(all.slice(head).reverse(), (PART * 2) / 3);
  return [...all.slice(0, head), `[${all.length - head - tail} lines left out]`, ...all.slice(all.length - tail)].join('\n').trimEnd();
}

/** What Go printed under each failed test's own markers, then the lines after its "--- FAIL". Output of tests that ran at the same time is left out. */
function goParts(lines, names) {
  const parts = new Map(); const add = (n, l) => (parts.get(n) ?? parts.set(n, []).get(n)).push(l);
  let now = null; let after = 0;
  for (const line of lines) {
    const mark = line.match(/^\s*=== (?:RUN|CONT|NAME)\s+(\S+)/)?.[1];
    const fail = line.match(GO_FAIL)?.[1] ?? line.match(GO_SUM)?.[1];
    if (mark || fail) { now = mark ?? fail; after = fail ? 400 : Infinity; } else if (GO_MARK.test(line)) now = null;
    if (now && after-- >= 0 && names.has(now)) add(now, line);
  }
  return parts;
}

/** pytest heads each block with the class and the test, but not the file. When two files share a name, the block that mentions the file wins. */
function pytestStart(lines, test) {
  const [file, ...rest] = test.split('::'); const name = rest.join('.');
  const all = lines.flatMap((l, i) => (l.match(/^_{3,} (.+?) _{3,}$/)?.[1] === name ? [i] : []));
  return all.find((i) => lines.slice(i, blockEnd(lines, i)).some((l) => l.includes(file))) ?? all[0] ?? lines.findIndex((l) => l.match(PY_FAIL)?.[1] === test);
}

/** Other test runners print one block for each failed test. It ends where the next one starts. */
function blockEnd(lines, start) {
  if (SPEC_FAIL.test(lines[start])) return specEnd(lines, start);
  let end = start + 1;
  while (JS_FAIL.test(lines[start]) && JS_FAIL.test(lines[end] ?? '')) end++; // tests that share one error
  while (end < lines.length && end < start + 80 && !BLOCK.test(lines[end])) end++;
  return end;
}

/** The part of the log that belongs to each failed test, so the next agent does not have to search a log of many megabytes. @returns {Map<string,string>} */
export function logParts(log, tests) {
  const lines = clean(log); const go = goParts(lines, new Set(tests)); const at = new Map();
  for (const read of [ginkgoErrors, vitestErrors, vitestLoose, jestErrors, nodeErrors, unittestErrors, connectionErrors, cleanupErrors]) read(lines, at);
  const block = (t) => { const i = at.get(t) ?? pytestStart(lines, t); return i < 0 ? [] : lines.slice(i, blockEnd(lines, i)); };
  return new Map(tests.map((t) => [t, fit(go.get(t) ?? block(t))]));
}

/**
 * Many projects end with a job that runs nothing itself: it goes red because another job did ("CI gate").
 * True only when the job's one script is a bare `exit 1`, or prints and tests a list of job results that has a failure in it.
 * Anything else, such as a second script, an action or an unknown command, is not such a job.
 */
export function isStatusJob(log) {
  const lines = clean(log); const groups = lines.flatMap((l, i) => (/^##\[group\]Run /.test(l) ? [i] : []));
  if (groups.length !== 1 || parseLog(log).length) return false;
  const end = lines.indexOf('##[endgroup]', groups[0]); if (end < 0) return false;
  const shell = lines.findIndex((l, i) => i > groups[0] && i < end && /^shell: /.test(l)); if (shell < 0) return false;
  const script = lines.slice(groups[0] + 1, shell).map((l) => l.trim()).filter(Boolean);
  const after = lines.slice(end + 1).filter((l) => l.trim() && !/^(Process completed with exit code 1\.|Cleaning up orphan processes)$/.test(l.trim()));
  if (script.length === 1 && script[0] === 'exit 1') return !after.length;
  const results = lines.slice(shell + 1, end).map((l) => l.match(/^\s+(\w+): ((?:(?:success|failure|cancelled|skipped) ?)+)$/)).find((m) => m && /failure/.test(m[2]));
  if (!results) return false;
  const known = new RegExp(`^(echo "[^"\`]*\\$${results[1]}"|case " ?\\$${results[1]} ?" in|\\*.*\\) exit 1 ;;|esac)$`);
  return script.every((l) => known.test(l)) && after.length <= 1 && after.every((l) => l.trim().endsWith(results[2].trim()));
}

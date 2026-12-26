// Finds failed tests and their error in a CI log. Knows Go, Vitest and Jest, and pytest. Runs in the browser too.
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
function vitestErrors(lines) {
  const found = new Map();
  lines.forEach((line, i) => {
    const name = line.match(JS_FAIL)?.[1];
    if (!name || found.get(jsName(name))) return;
    let from = i + 1;
    while (JS_FAIL.test(lines[from] ?? '')) from++;
    let end = from;
    while (end < lines.length && end < from + 15 && !JS_FAIL.test(lines[end])) end++;
    found.set(jsName(name), firstError(lines.slice(from, end)));
  });
  return found;
}

/** Jest: "FAIL file", then one "● suite › test" block for each failed test. */
function jestErrors(lines) {
  const found = new Map();
  let file = null;
  lines.forEach((line, i) => {
    file = line.match(JEST_FILE)?.[1] ?? (/^\s*(?:PASS\s|FAIL\s|Tests:\s)/.test(line) ? null : file);
    const name = file && line.match(JEST_TEST)?.[1];
    if (!name || found.get(`${file} > ${name}`)) return;
    let end = i + 1;
    while (end < lines.length && end < i + 16 && !JEST_TEST.test(lines[end]) && !JEST_FILE.test(lines[end])) end++;
    found.set(`${file} > ${name}`, firstError(lines.slice(i + 1, end)));
  });
  return found;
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

/** @returns {{test:string,error:string}[]} parent Go tests are dropped when a subtest failed. */
export function parseLog(log) {
  const lines = clean(log);
  const go = goErrors(lines);
  const names = [...go.keys()];
  for (const n of names) if (SKIP.has(n) || names.some((k) => k.startsWith(`${n}/`))) go.delete(n);
  return [...go, ...vitestErrors(lines), ...jestErrors(lines), ...pytestErrors(lines)].map(([test, error]) => ({ test, error }));
}

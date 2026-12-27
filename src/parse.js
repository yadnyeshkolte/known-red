// Finds failed tests and their error in a CI log. Knows Go, Vitest, Jest, Node's own test runner, pytest and unittest. Runs in the browser too.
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

/** The path inside the repo. GitHub checks a repo out under work/<repo>/<repo>, or D:\\a\\<repo>\\<repo> on Windows. */
const inRepo = (path) => path.replace(/\\+/g, '/').replace(/^(?:file:\/\/)?(?:.*\/work|[A-Za-z]:\/a)\/([^/]+)\/\1\//, '');

/** Reads `error:` from the details under a failed TAP test: plain, quoted, or a block of lines. */
function tapError(lines) {
  const i = lines.findIndex((l) => /^\s*error: /.test(l));
  if (i < 0) return '';
  const text = lines[i].replace(/^\s*error: /, '').trim();
  if (/^[|>][-+]?$/.test(text)) {
    const depth = lines[i].search(/\S/); const block = [];
    for (const l of lines.slice(i + 1)) { if (l.trim() && l.search(/\S/) <= depth) break; if (l.trim()) block.push(l.trim()); }
    return tidy(block[0]?.endsWith(':') && block[1] ? `${block[0]} ${block[1]}` : block[0] ?? '');
  }
  return tidy(/^'.*'$/.test(text) ? text.slice(1, -1).replaceAll("''", "'") : /^".*"$/.test(text) ? text.slice(1, -1).replace(/\\(["\\])/g, '$1') : text);
}

/** Node's test runner. It prints TAP or, in newer versions, a list called "failing tests" at the end. The number changes from run to run. */
function nodeErrors(lines) {
  const found = new Map(); const parents = [];
  lines.forEach((line, i) => {
    const open = line.match(TAP_NAME);
    if (open) { const d = open[1].length / 4; parents.length = d; parents[d] = open[2]; return; }
    const m = line.match(TAP_FAIL);
    if (m && /^\s*---\s*$/.test(lines[i + 1] ?? '') && !/ # (?:SKIP|TODO)\b/i.test(m[2])) {
      let end = i + 2;
      while (end < lines.length && end < i + 80 && !/^\s*\.\.\.\s*$/.test(lines[end])) end++;
      const info = lines.slice(i + 2, end);
      if (info.some((l) => /failureType: 'subtestsFailed'/.test(l))) return; // the subtest is reported on its own
      const file = info.map((l) => l.match(/^\s*location: '(.+?):\d+:\d+'/)?.[1]).find(Boolean);
      found.set([file && inRepo(file), ...parents.slice(0, m[1].length / 4), m[2]].filter(Boolean).join(' > '), tapError(info));
      return;
    }
    const file = line.match(SPEC_FILE)?.[1]; const name = file && lines[i + 1]?.match(/^\s*✖ (.+?) \([\d.]+ms\)\s*$/)?.[1];
    if (!name) return;
    let end = i + 2;
    while (end < lines.length && end < i + 20 && !SPEC_FILE.test(lines[end])) end++;
    found.set(`${inRepo(file)} > ${name}`, tidy(lines.slice(i + 2, end).find((l) => l.trim()) ?? ''));
  });
  return found;
}

/**
 * Python's unittest: a line of "=", then "FAIL: name (place)", then the traceback. "AssertionError: 1 != 2" says little once
 * the numbers are gone, so the line of code that failed is part of the error.
 */
function unittestErrors(lines) {
  const found = new Map();
  lines.forEach((line, i) => {
    const m = /^={70}$/.test(lines[i - 1] ?? '') && line.match(UNIT_FAIL);
    if (!m) return;
    let end = i + 1;
    while (end < lines.length && !/^={70}$/.test(lines[end]) && !/^Ran \d+ tests? in /.test(lines[end])) end++;
    const block = lines.slice(i + 1, end); const at = block.findLastIndex((l) => /^Traceback \(most recent call last\):/.test(l));
    const stop = at < 0 ? -1 : block.findIndex((l, n) => n > at && /^\S/.test(l));
    const file = stop < 0 ? -1 : block.findLastIndex((l, n) => n > at && n < stop && /^  File "/.test(l));
    const code = file < 0 ? '' : block[file + 1]?.trim() ?? '';
    const place = m[2] === m[1] || m[2].endsWith(`.${m[1]}`) ? m[2] : `${m[2]}.${m[1]}`; // Python before 3.11 leaves the test's name out
    found.set(place + m[3], stop < 0 ? '' : tidy(`${block[stop]}${code && !/^File "/.test(code) ? ` in ${code}` : ''}`));
  });
  return found;
}

/** @returns {{test:string,error:string}[]} parent Go tests are dropped when a subtest failed. */
export function parseLog(log) {
  const lines = clean(log);
  const go = goErrors(lines);
  const names = [...go.keys()];
  for (const n of names) if (SKIP.has(n) || names.some((k) => k.startsWith(`${n}/`))) go.delete(n);
  return [...go, ...vitestErrors(lines), ...jestErrors(lines), ...nodeErrors(lines), ...pytestErrors(lines), ...unittestErrors(lines)].map(([test, error]) => ({ test, error }));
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

/** Every other test runner prints one block that starts with the test's name. */
function blockPart(lines, test) {
  const name = test.split(/ > |::/).at(-1).split(' (')[0]; const flat = (l) => l.replace(/\s+/g, ' ');
  const starts = [/^_{3,} .* _{3,}$/, /^\s*(?:FAIL\b|●|✖|not ok\b)|^(?:FAIL|ERROR): /, /\bFAILED\b/];
  for (const start of starts) {
    const i = lines.findIndex((l) => start.test(l) && flat(l).includes(name));
    if (i < 0) continue;
    let end = i + 1;
    while (end < lines.length && end < i + 80 && !(end > i + 1 && start.test(lines[end]))) end++;
    return lines.slice(Math.max(0, i - 3), end);
  }
  return [];
}

/** The part of the log that belongs to each failed test, so the next agent does not have to search a log of many megabytes. @returns {Map<string,string>} */
export function logParts(log, tests) {
  const lines = clean(log); const go = goParts(lines, new Set(tests));
  return new Map(tests.map((t) => [t, fit(go.get(t) ?? blockPart(lines, t))]));
}

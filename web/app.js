import { decide, worst, sameFailure, keyOf, VERDICTS } from './lib/match.js';
import { parseLog } from './lib/parse.js';
import { report } from './lib/report.js';
import { wall } from './wall.js';

const app = document.getElementById('app');
const tip = document.getElementById('tip');
/** Builds an element. Text always goes in as text, never as HTML: test names and logs come from strangers. */
const h = (tag, props = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x !== null && x !== undefined && x !== false));
  return el;
};
/** The five answers differ by shape too. None of them is the red square or green ring, which mean "failed" and "passed" on the map. */
const SHAPES = {
  seen_before: [['path', { d: 'M15.9 6.4A7 7 0 1 0 17 10.6', fill: 'none', 'stroke-width': 2.8 }], ['path', { d: 'M18.6 1.6v7.2h-7.2z', stroke: 'none' }]],
  main_broken: [['path', { d: 'M10 2.4 18.6 17.4H1.4z', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }]],
  seen_unproven: [['path', { d: 'M10 1.8 18.2 10 10 18.2 1.8 10z', fill: 'none', 'stroke-width': 2.2, 'stroke-linejoin': 'round' }], ['path', { d: 'M10 1.8V18.2L1.8 10z', stroke: 'none' }]],
  failed_again: [['path', { d: 'M4 4 16 16M16 4 4 16', fill: 'none', 'stroke-width': 4.2, 'stroke-linecap': 'square' }]],
  no_record: [['circle', { cx: 10, cy: 10, r: 7.6, fill: 'none', 'stroke-width': 2.4, 'stroke-dasharray': '4.4 3.56' }]],
};
const shape = (verdict) => {
  const make = (tag, attrs) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
  const el = make('svg', { viewBox: '0 0 20 20', class: 'shape', 'aria-hidden': 'true', fill: 'currentColor', stroke: 'currentColor' });
  el.append(...SHAPES[verdict].map(([tag, attrs]) => make(tag, attrs)));
  return el;
};
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const runLink = (f) => (/^[\w.-]+\/[\w.-]+$/.test(f.repo) && /^[1-9]\d*$/.test(f.run) ? `https://github.com/${f.repo}/actions/runs/${f.run}` : null);
const safeLink = (u) => (/^https:\/\/github\.com\//.test(u ?? '') ? u : null);
const RERUN = { passed_on_rerun: 'A rerun of the same commit passed', failed_again: 'A rerun failed again', none: 'No rerun recorded' };
const FIELD = { seen_before: 'Seen before', main_broken: 'Main is broken too', seen_unproven: 'Seen, but not proven', failed_again: 'Red again', no_record: 'No earlier record' };
const SHORT = { seen_before: 'Seen before', main_broken: 'Main is broken', seen_unproven: 'Not proven flaky', failed_again: 'Red again', no_record: 'No earlier record' };

let data; let items = []; let byId = new Map(); let byKey = new Map();
let same = new Map(); // key: every row item of that exact failure, whatever the filters say
let twins = new Map(); // repo and test: the different errors it failed with
const state = { repo: '', verdict: '', open: new Set(), last: null, drawn: false };

function prepare() {
  const seen = new Map();
  // One line per test and commit: the same failure in five jobs of one run is one question.
  for (const f of [...data.failures].sort((a, b) => (a.at < b.at ? 1 : -1))) {
    const id = `${keyOf(f)}-${f.sha.slice(0, 8)}`;
    const old = seen.get(id);
    if (old) { old.records.push(f); if (f.outcome === 'passed_on_rerun') old.f = f; } else seen.set(id, { id, f, records: [f] });
  }
  byKey = Map.groupBy(data.failures, keyOf);
  items = [...seen.values()].map((x) => ({ ...x, d: decide(x.f, byKey.get(keyOf(x.f))) }));
  byId = new Map(items.map((x) => [x.id, x]));
  same = Map.groupBy(items, (x) => keyOf(x.f));
  twins = new Map([...Map.groupBy(items, (x) => `${x.f.repo} ${x.f.test}`)].map(([name, list]) => [name, [...new Map(list.map((x) => [keyOf(x.f), errorOf(x.f)])).values()]]));
}

const causeOf = (f) => data.causes.find((c) => sameKey(c, f));
const sameKey = (c, f) => c.key === keyOf(f);
const passes = (d) => d.earlier.filter((r) => r.outcome === 'passed_on_rerun').length;
const branches = (rows) => new Set(rows.map((r) => r.branch)).size;
const sign = (verdict, before) => h('span', { class: 'sign', 'data-verdict': verdict }, shape(verdict), h('span', { class: 'word' }, before, SHORT[verdict]));
const runOf = (f, text) => h('a', { href: runLink(f), target: '_blank', rel: 'noreferrer' }, text);

/** The failure on the first page: a short name, then the most passing reruns, then the most branches. */
function example() {
  return items.filter((x) => x.d.verdict === 'seen_before' && x.f.test.length <= 40 && x.d.earlier[0].branch !== x.f.branch) // the story needs two branches
    .sort((a, b) => passes(b.d) - passes(a.d) || branches(b.d.earlier) - branches(a.d.earlier))[0];
}

/** The agent's text for this failure, made by the same report() that the command line and the agent tools use. */
function agentText({ f, d, records }) {
  const jobs = records.filter((r) => r.run === f.run).map((r) => r.job);
  return report({ results: [{ failure: f, ...d, jobs, cause: d.verdict === 'no_record' ? undefined : causeOf(f) }], unread: [], red: ['this test'], answer: d });
}

/* ---- branch map ---- */
function branchMap(f, d, level = 'h3') {
  const lanes = Map.groupBy(d.earlier, (r) => r.branch);
  const start = Math.min(...[f, ...d.earlier].map((r) => Date.parse(r.at)));
  const end = Date.parse(f.at); const span = Math.max(end - start, 1);
  const mark = (r, mine) => {
    const passed = r.outcome === 'passed_on_rerun';
    const label = `${mine ? 'This failure' : r.branch}\n${full.format(new Date(r.at))} UTC\n${r.job}\n${RERUN[r.outcome] ?? RERUN.none}`;
    return h('a', {
      class: `mark${passed ? ' pair' : ''}`, href: runLink(r), target: '_blank', rel: 'noreferrer', 'aria-label': `${label.replaceAll('\n', ', ')}${runLink(r) ? '. Open the run on GitHub' : ''}`,
      'data-tip': label, style: { left: `${d.earlier.length ? ((Date.parse(r.at) - start) / span) * 100 : 50}%` },
    }, h('span', { class: 'red' }), passed && [h('span', { class: 'join' }), h('span', { class: 'green' })]);
  };
  const lane = (name, marks, mine) => h('li', { class: `lane${mine ? ' mine' : ''}` }, h('span', { class: 'branch', title: name }, name), h('span', { class: 'track' }, marks));
  // the same commit failing in several jobs would stack marks on one spot
  const once = (rows) => [...new Map(rows.map((r) => [`${r.sha}${r.outcome}`, r])).values()];
  const shown = [...lanes].slice(0, 9);
  return h('section', { class: 'block' },
    h(level, {}, 'Where this exact failure has been'),
    h('div', { class: 'map' },
      h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'red' }), 'Failed'), h('span', {}, h('i', { class: 'red' }), h('i', { class: 'join', style: { marginInline: '-.45rem' } }), h('i', { class: 'green' }), 'Failed, then the same commit passed on a rerun')),
      h('ul', {}, lane(lanes.has(f.branch) ? `${f.branch}, this commit` : f.branch, [mark(f, true)], true), shown.map(([name, rows]) => lane(name === f.branch ? `${name}, earlier commits` : name, once(rows).map((r) => mark(r))))),
      d.earlier.length > 0 && h('div', { class: 'axis' }, h('span'), h('div', {}, h('span', {}, day.format(start)), h('span', {}, day.format(end)))),
      lanes.size > shown.length && h('p', { class: 'quiet' }, `${plural(lanes.size - shown.length, 'more branch', 'more branches')} in the table below.`)),
    d.earlier.length > 0 && h('details', {}, h('summary', {}, 'Show as a table'), h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Branch', 'Failed at (UTC)', 'Job', 'Rerun', 'Run'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, d.earlier.map((r) => h('tr', {}, h('td', {}, r.branch), h('td', {}, full.format(new Date(r.at))), h('td', {}, r.job), h('td', {}, RERUN[r.outcome] ?? RERUN.none), h('td', {}, h('a', { href: runLink(r), target: '_blank', rel: 'noreferrer' }, 'Open')))))))));
}

function answerBox(d, level = 'h2') {
  return h('section', { class: 'answer', 'data-verdict': d.verdict }, h(level, { class: 'title' }, shape(d.verdict), h('span', {}, d.title)), h('p', { class: 'advice' }, d.advice), h('p', { class: 'reason' }, d.reason));
}

function causeBlock(cause, f, level = 'h3') {
  if (!cause) return null;
  const merged = cause.merged && f && cause.merged < f.at;
  return h('section', { class: 'block' }, h(level, {}, 'Known cause'), h('div', { class: 'fix' }, h('p', {}, cause.text),
    safeLink(cause.pr) && h('p', {}, h('a', { href: cause.pr, target: '_blank', rel: 'noreferrer' }, 'Read the fix on GitHub'),
      cause.merged && `, merged ${day.format(new Date(cause.merged))}.${merged ? ' That was before this failure, so check that your branch has it.' : ' That was after this failure.'}`)));
}

function detail(x) {
  if (!x) return h('section', { class: 'detail', id: 'detail' }, h('p', { class: 'loading' }, 'Pick a failure to see whose it is.'));
  const { f, d, records } = x;
  const jobs = new Set(records.map((r) => r.job)); const runs = new Set(records.map((r) => r.run));
  const later = { passed_on_rerun: 'Afterwards, a rerun of this commit passed. That is now proof for the next branch.', failed_again: 'Afterwards, a rerun of this commit failed again.' }[f.outcome];
  return h('section', { class: 'detail', id: 'detail', tabindex: '-1' },
    h('a', { class: 'back', href: '#/failures' }, 'Back to all failures'),
    h('div', { class: 'what' }, h('h1', {}, f.test), h('p', {}, `${f.repo}, branch ${f.branch}, `, runOf(f, `run on ${day.format(new Date(f.at))}`), jobs.size > 1 && `, in ${jobs.size} jobs`, runs.size > 1 && `, in ${runs.size} runs`),
      records.length > 1 && h('details', {}, h('summary', {}, 'Show every job that failed'), h('ul', { class: 'jobs' }, records.map((r) => h('li', {}, runOf(r, r.job), `, ${full.format(new Date(r.at))} UTC`))))),
    answerBox(d),
    branchMap(f, d),
    h('section', { class: 'block' }, h('h3', {}, 'What Known Red tells an agent about this failure'), h('pre', {}, agentText(x))),
    d.verdict !== 'no_record' && causeBlock(causeOf(f), f),
    h('section', { class: 'block' }, h('h3', {}, 'The error that was matched'), h('pre', {}, f.error)),
    records.some((r) => r.log) && h('section', { class: 'block' }, h('h3', {}, 'Saved log'), h('p', {}, 'The part of the log about this test is saved in Meko. While no cause is known, an agent that looks into a later failure like this one can read it.')),
    later && h('section', { class: 'block' }, h('h3', {}, 'What happened next'), h('p', {}, later)));
}

/** The end of a long name tells tests apart, so it gets the space. The same test with another error also shows that error. */
function nameOf(f) {
  const cut = f.test.lastIndexOf(' > ');
  return [cut > 0 && h('span', { class: 'path' }, f.test.slice(0, cut)), h('span', { class: 'name' }, cut > 0 ? f.test.slice(cut + 3) : f.test),
    twins.get(`${f.repo} ${f.test}`).length > 1 && h('span', { class: 'path' }, `Error: ${newPart(errorOf(f), twins.get(`${f.repo} ${f.test}`))}`)];
}
const errorOf = (f) => f.error.replace(/^\S+:\d+:\s*/, '');
/** Long errors can start the same, so this one starts at the word where they differ. */
function newPart(text, all) {
  let i = 0;
  while (i < text.length && all.every((t) => t[i] === text[i])) i++;
  i = text.lastIndexOf(' ', i) + 1;
  return i > 24 ? `… ${text.slice(i)}` : text;
}
function row(x, current) {
  return h('a', { href: `#/f/${x.id}`, 'aria-current': x === current && 'true' }, nameOf(x.f),
    h('span', { class: 'meta' }, sign(x.d.verdict), h('span', {}, `${x.f.repo.split('/')[1]}, ${day.format(new Date(x.f.at))}`)));
}
/** The same test failing the same way is one row. It opens to show every single failure with its own answer. */
function group(key, list, current) {
  const every = same.get(key); const part = list.length < every.length; // a filter on the answer can leave only some of them
  if (every.length === 1) return h('li', {}, row(list[0], current));
  const mixed = new Set(list.map((x) => x.d.verdict)).size > 1;
  const box = h('details', { open: state.open.has(key), ontoggle: () => (box.open ? state.open.add(key) : state.open.delete(key)) },
    h('summary', { class: list.includes(current) && 'here' }, nameOf(list[0].f),
      h('span', { class: 'meta' }, sign(list[0].d.verdict, mixed && !part && 'Latest: '), h('span', {}, `${list[0].f.repo.split('/')[1]}, ${day.format(new Date(list[0].f.at))}`)),
      h('span', { class: 'times' }, part ? `${list.length} of ${every.length} times got this answer` : `${every.length} times on ${plural(branches(every.map((x) => x.f)), 'branch', 'branches')}`)),
    h('ul', {}, list.map((x) => h('li', {}, h('a', { href: `#/f/${x.id}`, 'aria-current': x === current && 'true' }, h('span', { class: 'branch' }, x.f.branch), h('span', { class: 'meta' }, sign(x.d.verdict), h('span', {}, day.format(new Date(x.f.at)))))))));
  return h('li', {}, box);
}

function failures(id) {
  const repos = [...new Set(items.map((x) => x.f.repo))].sort();
  const pick = (label, key, options) => h('label', {}, label, h('select', { 'data-filter': key, onchange: (e) => { state[key] = e.target.value; draw(); box.querySelector(`[data-filter=${key}]`).focus(); } },
    options.map(([v, t]) => h('option', { value: v, selected: state[key] === v }, t))));
  const box = h('div', { class: `split${id ? ' open' : ''}` });
  const draw = () => {
    const list = items.filter((x) => (!state.repo || x.f.repo === state.repo) && (!state.verdict || x.d.verdict === state.verdict));
    const groups = Map.groupBy(list, (x) => keyOf(x.f));
    const current = id ? byId.get(id) : matchMedia('(min-width: 761px)').matches ? list[0] : null;
    if (id && current) state.open.add(keyOf(current.f));
    const old = box.querySelector('.rows')?.scrollTop;
    const rows = h('ul', { class: 'rows' }, [...groups].map(([key, found]) => group(key, found, current)));
    const count = !items.length ? 'This memory is empty.' : !list.length ? 'No failure fits both filters. Set one back to All.'
      : `${plural(list.length, 'failure')}, newest first${groups.size < list.length ? `. The same failure is one row, so ${plural(groups.size, 'row')}.` : ''}`;
    box.replaceChildren(h('section', { class: 'list', 'aria-label': 'Failures' },
      h('div', { class: 'filters' }, pick('Repository', 'repo', [['', 'All'], ...repos.map((r) => [r, r])]), pick('Answer', 'verdict', [['', 'All'], ...Object.keys(VERDICTS).filter((v) => items.some((x) => x.d.verdict === v)).map((v) => [v, SHORT[v]])])),
      h('p', { class: 'count', role: 'status' }, count), rows), detail(current));
    if (old !== undefined) rows.scrollTop = old;
  };
  draw();
  return box;
}

/* ---- first page ---- */
/** The first branch with a passing rerun, and the next branch that failed the same way. */
function loopOf({ f, d }) {
  const line = [...d.earlier, f].sort((a, b) => (a.at < b.at ? -1 : 1)); const all = byKey.get(keyOf(f));
  const first = line.find((r) => r.outcome === 'passed_on_rerun');
  const next = first && line.find((r) => r.at > first.at && r.branch !== first.branch && decide(r, all).verdict === 'seen_before');
  return next && { first, next, before: decide(first, all), after: decide(next, all) };
}

function memoryLoop(x) {
  const loop = loopOf(x);
  if (!loop) return null;
  const { first, next, before, after } = loop; const { f, d } = x;
  const date = (r) => day.format(new Date(r.at));
  const red = () => h('i', { class: 'red' }); const green = () => h('i', { class: 'green' });
  const wire = () => h('i', { class: 'wire' });
  const says = (a) => h('div', { class: 'says', 'data-verdict': a.verdict }, h('p', { class: 'sign' }, shape(a.verdict), h('span', { class: 'word' }, SHORT[a.verdict])), h('p', {}, a.advice));
  const later = decide({ ...f, branch: '', sha: '', at: data.taken }, byKey.get(keyOf(f)));
  const el = h('section', { class: 'loop', 'aria-labelledby': 'loop' }, h('div', { class: 'wide' },
    h('h2', { id: 'loop' }, 'One branch’s rerun becomes the next branch’s answer'),
    h('p', { class: 'lead' }, 'The same test failed the same way on both branches below. Known Red’s answer changed because its memory in Meko did.'),
    h('div', { class: 'steps' }, h('ol', { role: 'list' },
      h('li', {}, h('p', { class: 'who' }, runOf(first, first.branch), h('span', {}, `failed on ${date(first)}`)), h('div', { class: 'at' }, red(), wire()),
        h('div', { class: 'then' }, h('p', {}, before.verdict === 'no_record' ? 'Nothing earlier to find. Known Red answers:' : 'No proof yet. Known Red answers:'), says(before))),
      h('li', {}, h('p', { class: 'who' }, h('b', {}, 'Same commit, run again'), h('span', {}, 'passed')), h('div', { class: 'at' }, green(), wire()),
        h('div', { class: 'then' }, h('p', {}, 'The same code went red, then green. That is proof the next branch can use.'))),
      h('li', { class: 'meko' }, h('h3', {}, 'Saved in Meko'), h('p', {}, 'One memory that every branch checks.'),
        h('ul', {}, h('li', {}, red(), h('span', {}, 'This test failed with this error')), h('li', {}, green(), h('span', {}, 'A rerun of the same commit passed')))),
      h('li', {}, h('p', { class: 'who' }, runOf(next, next.branch), h('span', {}, `failed on ${date(next)}`)), h('div', { class: 'at' }, wire(), red()),
        h('div', { class: 'then' }, h('p', {}, 'Same test, same error. Known Red answers:'), says(after)))),
    next.outcome === 'passed_on_rerun' && [h('i', { class: 'return' }), h('p', { class: 'returned' }, green(), h('span', {}, 'Its rerun passed too, and that is saved as well.'))]),
    h('p', { class: 'grown' }, `By ${date(f)}, when ${f.branch} failed, the memory held this failure from ${plural(branches(d.earlier), 'other branch', 'other branches')}, with ${plural(passes(d), 'passing rerun')}.`,
      f.outcome === 'passed_on_rerun' && later.verdict === 'seen_before' && ` Its own rerun passed too, so the next branch is told ${plural(branches(later.earlier), 'branch', 'branches')} and ${plural(passes(later), 'passing rerun')}.`),
    h('p', { class: 'quiet' }, 'These failures were imported from the project’s GitHub history. This is what Known Red answers for each one, not something an agent was told at the time.',
      f.repo === 'yugabyte/meko' && ' The tested project here is Meko’s own code. Meko is also where Known Red keeps its memory.')));
  // Drawn once, starting as the line comes into view, so nothing already seen is erased. Without the animation it is simply complete.
  if (!state.drawn && 'IntersectionObserver' in window) {
    // Once drawn, the class goes away: turning the phone or resizing the window would otherwise play it again.
    const settle = () => Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => el.classList.remove('draw'));
    const eye = new IntersectionObserver((seen) => { if (seen.some((s) => s.isIntersecting)) { state.drawn = true; el.classList.add('draw'); eye.disconnect(); settle(); } });
    eye.observe(el.querySelector('.at'));
  }
  return el;
}

function home() {
  const promise = h('header', { class: 'wide opening' }, h('h1', {}, 'A check went red. Did you break it?'),
    h('p', {}, 'Known Red is a shared memory of failed checks, kept in Meko. A coding agent asks it before it changes any code. Drag the line to ask on another day.'));
  const x = example();
  const more = h('p', { class: 'actions' }, items.length > 0 && h('a', { class: 'button', href: '#/failures' }, `See all ${plural(items.length, 'failure')}`), h('a', { class: 'button plain', href: '#/try' }, 'Check a failure'));
  if (!x) {
    return h('div', { class: 'home' }, h('div', { class: 'wide' }, promise, h('p', { class: 'lead' }, items.length ? 'No failure in this memory has a passing rerun on another branch yet, so there is no example to show here.'
      : 'This memory is empty. Fill it from a project’s recent history: node src/cli.js learn owner/repo'), more));
  }
  const { f, d } = x;
  return h('div', { class: 'home' }, promise, wall({ h, shape, items, byKey, first: x, end: data.taken, words: FIELD }), h('div', { class: 'wide' }, more),
    memoryLoop(x),
    h('section', { class: 'wide told', 'aria-labelledby': 'told' }, h('h2', { id: 'told' }, 'A person and an agent get the same answer'),
      h('p', { class: 'lead' }, `Both are about ${f.test} on ${f.branch}. A coding agent can ask through a tool call, before it changes any code.`),
      h('div', { class: 'both' }, h('div', {}, h('h3', {}, 'What a person sees'), h('div', {}, answerBox(d, 'h4'), causeBlock(causeOf(f), f, 'h4'))), h('div', {}, h('h3', {}, 'What the agent receives'), h('pre', {}, agentText(x))))));
}

/* ---- check a failure ---- */
const MOST = 25; // the same limit as the command line: more than this in one run is a broken build
/** @param told what report() needs: the agent's text is made from the same answers that are shown here */
function results(list, told, note) {
  const w = worst(list.map((x) => x.d));
  const partial = told.unread.length || told.notChecked;
  return h('div', { class: 'results', tabindex: '-1', role: 'region', 'aria-label': 'Answer' },
    partial ? h('p', { class: 'problem' }, 'Not every failure could be checked. Treat this run as yours.') : list.length > 1 && h('p', { class: 'lead' }, `${list.length} tests failed. For the whole run: ${w.advice}`),
    list.map(({ f, d, c }) => h('div', { class: 'result' }, h('p', { class: 'name' }, f.test), answerBox(d), d === list[0].d && note, d.earlier.length > 0 && branchMap(f, d), d.verdict !== 'no_record' && causeBlock(c, f), h('section', { class: 'block' }, h('h3', {}, 'The error that was matched'), h('pre', {}, f.error || 'None found in the log.')))),
    h('section', { class: 'block' }, h('h3', {}, 'What an agent receives for this'), h('pre', {}, report(told))));
}

const SAMPLE = { repo: 'yugabyte/meko', branch: 'my-branch', log: '--- FAIL: TestFirstStartMovesAgentsBackOnce (2.12s)\n    agent_test.go:376: the second start moved Kiro CLI again: {"mcpServers": {"meko": {\nFAIL' };
function tryPage() {
  const out = h('div'); const trouble = h('div', { role: 'alert' });
  const problem = (t) => { out.replaceChildren(); trouble.replaceChildren(h('p', { class: 'problem' }, t)); trouble.scrollIntoView({ block: 'nearest' }); };
  const show = (el) => { trouble.replaceChildren(); out.replaceChildren(el); el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'start' }); };
  const repos = [...new Set(items.map((x) => x.f.repo))].sort();
  const repo = h('select', { id: 'repo' }, repos.map((r) => h('option', { value: r }, r)));
  const branch = h('input', { id: 'branch', value: 'my-branch', autocomplete: 'off', spellcheck: 'false' });
  const log = h('textarea', { id: 'log', spellcheck: 'false', placeholder: '--- FAIL: TestName (0.06s)\n    name_test.go:12: what went wrong', oninput: () => lead() });
  const checkLog = (e, sample) => {
    e?.preventDefault();
    const found = parseLog(log.value);
    if (!log.value.trim()) return problem('Paste the part of the log that shows the failed test.');
    if (!found.length) return problem('No failed test found. Include the line that starts with "--- FAIL", "FAIL" or "FAILED", and the lines around it.');
    const at = new Date().toISOString();
    const list = found.slice(0, MOST).map((t) => {
      const f = { ...t, repo: repo.value, branch: branch.value.trim() || 'my-branch', sha: 'pasted', run: 0, job: 'pasted log', at, outcome: 'none' };
      const d = decide(f, data.failures.filter((r) => sameFailure(r, f)));
      return { f, d, c: d.verdict === 'no_record' ? undefined : causeOf(f) };
    });
    const notChecked = found.length - list.length;
    const told = { results: list.map(({ f, d, c }) => ({ failure: f, ...d, cause: c })), unread: [], notChecked, red: ['pasted log'], answer: notChecked ? null : worst(list.map((x) => x.d)) };
    const first = example(); const { d } = list[0];
    const grown = sample && first && sameFailure(first.f, list[0].f) && passes(d) > passes(first.d);
    show(results(list, told, grown && h('p', { class: 'quiet grew' }, `The first page shows this failure as it stood on ${day.format(new Date(first.f.at))}: ${plural(branches(first.d.earlier), 'branch', 'branches')} and ${plural(passes(first.d), 'passing rerun')}. That failure is now in the memory too, so a new branch gets ${plural(branches(d.earlier), 'branch', 'branches')} and ${plural(passes(d), 'passing rerun')}.`)));
  };
  const link = h('input', { id: 'link', type: 'url', required: true, placeholder: 'https://github.com/owner/repo/actions/runs/123', autocomplete: 'off' });
  const go = h('button', {}, 'Check this run');
  const checkLink = async (e) => {
    e.preventDefault(); go.disabled = true; go.textContent = 'Reading the logs…';
    try {
      const res = await fetch('api/check', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ link: link.value.trim() }) });
      const r = await res.json();
      if (!res.ok) return problem(r.error);
      if (!r.results.length) return problem(r.red.length ? `No failed test found in the log of ${r.red.join(', ')}. Treat this run as yours.` : 'Nothing failed in this run.');
      show(results(r.results.map((x) => ({ f: x.failure, d: x, c: x.cause })), r));
      load();
    } catch { problem('The local server did not answer. Is "npm start" still running?'); } finally { go.disabled = false; go.textContent = 'Check this run'; }
  };
  const own = h('button', {}, 'Check this log');
  const real = repos.includes(SAMPLE.repo) && h('button', { type: 'button', onclick: () => { repo.value = SAMPLE.repo; branch.value = SAMPLE.branch; log.value = SAMPLE.log; lead(); checkLog(null, true); } }, 'Try a real failure');
  // One main button at a time: the example while the box is empty, your own log once there is one.
  const lead = () => { const empty = !log.value.trim() && real; own.classList.toggle('second', Boolean(empty)); if (real) real.classList.toggle('second', !empty); };
  lead();
  return h('div', { class: 'page' }, h('h1', {}, 'Is this red yours?'),
    data.live
      ? [h('p', { class: 'lead' }, 'Give a failed GitHub Actions run. The answer and its reasoning are saved in Meko for the next agent.'),
        h('form', { class: 'form', onsubmit: checkLink }, h('div', { class: 'field' }, h('label', {}, 'Link to the failed run', link)), go)]
      : h('p', { class: 'lead' }, 'Paste a failed log. It is checked in your browser against the saved history and is not sent anywhere.'),
    h('section', { class: 'block' }, data.live && h('h3', {}, 'Or paste a log'),
      h('form', { class: 'form', onsubmit: checkLog }, h('div', { class: 'pairs' }, h('div', { class: 'field' }, h('label', {}, 'Repository', repo)), h('div', { class: 'field' }, h('label', {}, 'Your branch', branch))),
        h('div', { class: 'field' }, h('label', {}, 'Failed log (Go, Ginkgo, Vitest, Jest, Node, pytest or unittest)', log)),
        h('div', { class: 'actions' }, real, own))), trouble, out);
}

/* ---- proof ---- */
const more = (n) => (n === 0 ? 'the same' : `${Math.abs(n)}% ${n > 0 ? 'more' : 'less'}`);
function proof() {
  const part = (truth) => data.test.filter((t) => t.truth === truth);
  const flaky = part('flaky'); const real = part('real');
  const n = (l, v) => l.filter((t) => t.verdict === v).length;
  const bar = (title, list) => {
    const parts = ['seen_before', 'main_broken', 'seen_unproven', 'no_record'].map((v) => [v, n(list, v)]).filter(([, c]) => c);
    return h('div', {}, h('h2', {}, title), h('div', { class: 'bar', role: 'img', 'aria-label': parts.map(([v, c]) => `${SHORT[v]}: ${c}`).join(', ') }, parts.map(([v, c]) => h('i', { 'data-verdict': v, style: { flex: c }, 'data-tip': `${SHORT[v]}: ${c} of ${list.length}` }, shape(v)))),
      h('div', { class: 'parts' }, parts.map(([v, c]) => h('span', { class: 'sign', 'data-verdict': v }, shape(v), `${SHORT[v]}: ${c}`))));
  };
  const wrong = n(real, 'seen_before');
  const limits = h('h2', { tabindex: '-1' }, 'What this does not show');
  return h('div', { class: 'page' }, h('h1', {}, `${wrong} of ${real.length} real failures excused, ${n(flaky, 'seen_before')} of ${flaky.length} flaky ones recognised`),
    h('p', { class: 'lead' }, 'This replays real CI failures from four public projects in time order. Each one could only see failures that started before it.'),
    h('p', {}, h('button', { class: 'link', type: 'button', onclick: () => { limits.focus({ preventScroll: true }); limits.scrollIntoView({ block: 'start' }); } }, 'Read what this does not show')),
    h('section', { class: 'block bars' }, bar(`${flaky.length} flaky failures: GitHub shows the same commit red, then green on a rerun`, flaky), bar(`${real.length} real failures: fixed by changing the code or the test`, real)),
    h('section', { class: 'block' }, h('h2', {}, 'Does it save an agent work? With a useful record, yes. Without one, it adds work.'),
      h('p', { class: 'quiet' }, 'Codex (gpt-6.3-astra) chose the next step for 38 of these failures, once from scratch and once with Known Red. A useful record means a rerun that passed, or main broken the same way.'),
      h('div', { class: 'scroll' }, h('table', { class: 'agents' }, h('thead', {}, h('tr', {}, ['Failures', 'Good next steps', 'Steps taken', 'Tokens', 'Time'].map((t, i) => h('th', { scope: 'col', class: i ? 'n' : '' }, t)))),
        h('tbody', {}, data.agents.map((r) => h('tr', {}, h('th', { scope: 'row' }, { useful: `${r.failures} with a useful record`, other: `${r.failures} without one`, all: `All ${r.failures}` }[r.group]),
          [`${r.good[0]} to ${r.good[1]}`, `${r.steps[0]} to ${r.steps[1]}`, more(r.tokens), more(r.time)].map((t) => h('td', { class: 'n' }, t))))))),
      h('p', { class: 'quiet' }, 'In each pair, the first number is from scratch and the second is with Known Red. Most tokens were cached, which makes them cheaper: without the cached part it is ', `${more(data.agents[0].uncached)} with a useful record and ${more(data.agents[1].uncached)} without. One model, one run per case, and only the decision was timed. The test ran before log parts were saved.`)),
    h('section', { class: 'block' }, limits, h('ul', { class: 'limits' },
      h('li', {}, 'The flaky cases were chosen because the same test had failed on another branch before. Many flaky failures have no earlier record, and Known Red cannot help with those.'),
      h('li', {}, `${real.length} real failures is a small number. They were labelled by reading each fix, with no second reviewer. Only ${real.length - n(real, 'no_record')} had failed the same way on another branch before, so the risky case is barely tested.`),
      h('li', {}, 'This is not a blind test. The log reader was corrected while looking at these same failures, which moved the result from 15 to 16.'),
      h('li', {}, 'The replay treats a rerun result as known from the moment its run started. In real use it is known a little later.'),
      h('li', {}, 'Matching is exact on purpose. An earlier, looser version recognised more flaky failures but also excused a real one, so it was dropped.'))));
}

/* ---- pages ---- */
const TITLES = { home: 'Known Red', failures: 'Failures, Known Red', try: 'Check a failure, Known Red', proof: 'Does it work? Known Red' };
let shown;
function route() {
  const [, page = '', id] = location.hash.split('/');
  const name = { try: 'try', proof: 'proof', failures: 'failures', f: 'failures' }[page] ?? 'home';
  const pick = page === 'f' && id ? id : undefined;
  for (const a of document.querySelectorAll('[data-page]')) {
    if (a.dataset.page === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  tip.hidden = true;
  document.title = TITLES[name];
  const wide = matchMedia('(min-width: 761px)').matches;
  const top = document.querySelector('.rows')?.scrollTop;
  const inside = app.contains(document.activeElement);
  app.replaceChildren({ home, try: tryPage, proof, failures: () => failures(pick) }[name]());
  // The page was replaced, so put the view and the keyboard back where the reader was.
  const rows = document.querySelector('.rows');
  if (rows && top) rows.scrollTop = top;
  const at = rows && [...rows.querySelectorAll('a')].find((a) => a.getAttribute('href') === `#/f/${pick ?? state.last}`);
  if (pick) state.last = pick;
  if (!wide || name !== 'failures') scrollTo(0, 0);
  if (at && (wide || !pick)) { if (pick || shown === 'failures') at.scrollIntoView({ block: shown === 'failures' && wide ? 'nearest' : 'center' }); if (inside) at.focus({ preventScroll: true }); }
  else if (inside) (pick ? document.getElementById('detail') : app).focus({ preventScroll: true });
  shown = name;
}
async function load() {
  const res = await fetch('data.json');
  if (!res.ok) throw new Error();
  data = await res.json(); prepare();
  document.getElementById('source').textContent = `${data.live ? 'Live from' : 'Copy of'} ${data.engine}, ${day.format(new Date(data.taken))}`;
}
const showTip = (e) => {
  const el = e.target.closest?.('[data-tip]');
  if (!el) { tip.hidden = true; return; }
  tip.textContent = el.dataset.tip; tip.hidden = false;
  const r = el.getBoundingClientRect(); const t = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2))}px`;
  tip.style.top = `${r.top - t.height - 6 > 4 ? r.top - t.height - 6 : r.bottom + 6}px`;
};
for (const type of ['pointerover', 'focusin']) document.addEventListener(type, showTip);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') tip.hidden = true; });
document.addEventListener('scroll', () => { tip.hidden = true; }, true);
addEventListener('hashchange', route);
document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); (document.getElementById('detail') ?? app).focus(); }); // keeps the page's own address
load().then(route, () => app.replaceChildren(h('p', { class: 'loading' }, 'The failure history could not be read. If you run this yourself, check the terminal for the reason.')));

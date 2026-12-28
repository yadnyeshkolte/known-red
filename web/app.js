import { asOf, decide, worst, sameFailure, keyOf, VERDICTS } from './lib/match.js';
import { parseLog } from './lib/parse.js';
import { recordText, report } from './lib/report.js';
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
const num = new Intl.NumberFormat('en-GB');
const plural = (n, one, many = `${one}s`) => `${num.format(n)} ${n === 1 ? one : many}`;
const percent = (a, b) => `${Math.round((a / b) * 100)}%`;
const runLink = (f) => (/^[\w.-]+\/[\w.-]+$/.test(f.repo) && /^[1-9]\d*$/.test(f.run) ? `https://github.com/${f.repo}/actions/runs/${f.run}` : null);
const safeLink = (u) => (/^https:\/\/github\.com\//.test(u ?? '') ? u : null);
const rerunOf = (r) => ({ passed_on_rerun: r.firstRerun === 'failed' ? 'Red again, then a later rerun passed' : 'A rerun of the same commit passed', failed_again: 'A rerun failed again' }[r.outcome] ?? (r.firstRerun === 'failed' ? 'The rerun was red again' : 'No rerun recorded'));
const keyFor = (f) => f.key ??= keyOf(f); // records from Meko bring their key, a pasted failure does not
const FIELD = { seen_before: 'Seen before', main_broken: 'Main is broken', seen_unproven: 'Not proven flaky', failed_again: 'Red again', no_record: 'No earlier record' };
const SHORT = { seen_before: 'Seen before', main_broken: 'Main is broken', seen_unproven: 'Not proven flaky', failed_again: 'Red again', no_record: 'No earlier record' };

let data; let items = []; let byId = new Map(); let byKey = new Map();
let same = new Map(); // key: every row item of that exact failure, whatever the filters say
let twins = new Map(); // repo and test: the different errors it failed with
const state = { repo: '', answer: '', q: '', rows: 100, open: new Set(), last: null };

function prepare() {
  const seen = new Map();
  // One line per test and commit: the same failure in five jobs of one run is one question.
  for (const f of [...data.failures].sort((a, b) => (a.at < b.at ? 1 : -1))) {
    const id = `${keyFor(f)}-${f.sha.slice(0, 8)}`;
    const old = seen.get(id);
    if (old) { old.records.push(f); if (f.outcome === 'passed_on_rerun') old.f = f; } else seen.set(id, { id, f, records: [f] });
  }
  byKey = Map.groupBy(data.failures, keyFor);
  items = [...seen.values()].map((x) => ({ ...x, d: decide(x.f, asOf(byKey.get(keyFor(x.f)), x.f.at)) }));
  byId = new Map(items.map((x) => [x.id, x]));
  same = Map.groupBy(items, (x) => keyFor(x.f));
  twins = new Map([...Map.groupBy(items, (x) => `${x.f.repo} ${x.f.test}`)].map(([name, list]) => [name, [...new Map(list.map((x) => [keyFor(x.f), errorOf(x.f)])).values()]]));
}

const causeOf = (f) => data.causes.find((c) => sameKey(c, f));
const sameKey = (c, f) => c.key === keyFor(f);
const passes = (d) => d.earlier.filter((r) => r.outcome === 'passed_on_rerun').length;
const branches = (rows) => new Set(rows.map((r) => r.branch)).size;
const sign = (verdict, before) => h('span', { class: 'sign', 'data-verdict': verdict }, shape(verdict), h('span', { class: 'word' }, before, SHORT[verdict]));
const runOf = (f, text) => h('a', { href: runLink(f), target: '_blank', rel: 'noreferrer' }, text);

/** The failure on the first page: a short name, then the most passing reruns, then the most branches. */
function example() {
  const fit = items.filter((x) => x.d.verdict === 'seen_before' && x.f.test.length <= 40 && x.d.earlier[0].branch !== x.f.branch); // the story needs two branches
  // Best is one where the proof took a week or more to arrive: there you can see the answer change. Then the one that hit the most branches.
  const wait = (x) => { const own = byKey.get(keyFor(x.f)); const proof = own.filter((r) => r.outcome === 'passed_on_rerun').map((r) => Date.parse(r.rerunAt)); return Math.min(...proof) - Math.min(...own.map((r) => Date.parse(r.at))); };
  const slow = fit.filter((x) => wait(x) >= 7 * 864e5);
  return (slow.length ? slow : fit).sort((a, b) => branches(b.d.earlier) - branches(a.d.earlier) || passes(b.d) - passes(a.d))[0];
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
    const label = `${mine ? 'This failure' : r.branch}\n${full.format(new Date(r.at))} UTC\n${r.job}\n${rerunOf(r)}`;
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
      h('tbody', {}, d.earlier.map((r) => h('tr', {}, h('td', {}, r.branch), h('td', {}, full.format(new Date(r.at))), h('td', {}, r.job), h('td', {}, rerunOf(r)), h('td', {}, h('a', { href: runLink(r), target: '_blank', rel: 'noreferrer' }, 'Open')))))))));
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
    h('a', { class: 'back', href: listLink() }, 'Back to all failures'),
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
  const box = h('details', { open: state.open.has(key), ontoggle: () => { if (box.open) { state.open.add(key); fill(); } else state.open.delete(key); } },
    h('summary', { class: list.includes(current) && 'here' }, nameOf(list[0].f),
      h('span', { class: 'meta' }, sign(list[0].d.verdict, mixed && !part && 'Latest: '), h('span', {}, `${list[0].f.repo.split('/')[1]}, ${day.format(new Date(list[0].f.at))}`)),
      h('span', { class: 'times' }, part ? `${list.length} of ${every.length} times got this answer` : `${every.length} times on ${plural(branches(every.map((x) => x.f)), 'branch', 'branches')}`)),
    h('ul'));
  // Filled when it is opened: a failure can have come back 150 times.
  const fill = () => { const ul = box.lastChild; if (!ul.children.length) ul.append(...list.map((x) => h('li', {}, h('a', { href: `#/f/${x.id}`, 'aria-current': x === current && 'true' }, h('span', { class: 'branch' }, x.f.branch), h('span', { class: 'meta' }, sign(x.d.verdict), h('span', {}, day.format(new Date(x.f.at)))))))); };
  if (box.open) fill();
  return h('li', {}, box);
}

function failures(id) {
  const repos = [...new Set(items.map((x) => x.f.repo))].sort(); const current = id ? byId.get(id) : null;
  if (current) state.open.add(keyFor(current.f));
  const count = h('p', { class: 'count', role: 'status' }); const rows = h('ul', { class: 'rows' });
  const change = (key) => (e) => { state[key] = e.target.value; state.rows = 100; rows.scrollTop = 0; draw(); if (!id) history.replaceState(null, '', listLink()); };
  const pick = (label, key, options) => h('label', {}, label, h('select', { onchange: change(key) }, options.map(([v, t]) => h('option', { value: v, selected: state[key] === v }, t))));
  const box = h('div', { class: `split${id ? ' open' : ''}` });
  const draw = () => {
    const q = state.q.trim().toLowerCase();
    const list = items.filter((x) => (!state.repo || x.f.repo === state.repo) && (!state.answer || x.d.verdict === state.answer) && (!q || `${x.f.test}\n${x.f.error}\n${x.f.branch}`.toLowerCase().includes(q)));
    const groups = [...Map.groupBy(list, (x) => keyFor(x.f))]; const now = current ?? (matchMedia('(min-width: 761px)').matches ? list[0] : null);
    const at = groups.findIndex(([key]) => now && key === keyFor(now.f)); const shown = Math.max(state.rows, at + 20);
    rows.replaceChildren(...groups.slice(0, shown).map(([key, found]) => group(key, found, now)));
    if (groups.length > shown) rows.append(h('li', { class: 'further' }, h('button', { type: 'button', class: 'second', onclick: () => { state.rows = shown + 200; draw(); } }, `Show more of the ${num.format(groups.length)} rows`)));
    count.textContent = !items.length ? 'This memory is empty.' : !list.length ? 'Nothing fits. Clear the search or set a filter back to All.'
      : `${plural(list.length, 'failure')}, newest first${groups.length < list.length ? `. The same failure is one row, so ${plural(groups.length, 'row')}.` : ''}`;
    if (!id) box.lastChild.replaceWith(detail(now));
  };
  box.append(h('section', { class: 'list', 'aria-label': 'Failures' },
    h('div', { class: 'filters' }, h('label', { class: 'search' }, 'Search', h('input', { type: 'search', value: state.q, placeholder: 'Test, error or branch', autocomplete: 'off', spellcheck: 'false', oninput: change('q') })),
      pick('Repository', 'repo', [['', 'All'], ...repos.map((r) => [r, r])]), pick('Answer', 'answer', [['', 'All'], ...Object.keys(VERDICTS).filter((v) => items.some((x) => x.d.verdict === v)).map((v) => [v, SHORT[v]])])),
    count, rows), detail(current));
  draw();
  return box;
}
/** The filters live in the address, so Back and a shared link show the same list. */
const listLink = () => { const p = new URLSearchParams(['q', 'repo', 'answer'].filter((k) => state[k]).map((k) => [k, state[k]])); return `#/failures${p.size ? `?${p}` : ''}`; };

/* ---- first page ---- */
/** One failure, branch by branch: what the memory could answer at that moment, and what the rerun then did. */
function story({ f, d }) {
  const all = byKey.get(keyFor(f)); const line = [...d.earlier, f].sort((a, b) => (a.at < b.at ? -1 : 1));
  if (line.length < 2) return null;
  const told = line.map((r) => decide(r, asOf(all, r.at)).verdict); const since = told.indexOf('seen_before');
  const did = (r) => (r.outcome === 'passed_on_rerun' ? ['green', r.firstRerun === 'failed' ? 'Red again, then passed' : 'Passed on a rerun'] : r.outcome === 'failed_again' || r.firstRerun === 'failed' ? ['red', 'Red again'] : [null, 'No rerun recorded']);
  // Shown at first: how it began and the moment the answer changed. What lies between is folded into one row.
  const turn = since > 4 ? since - 1 : 0; const shows = (i) => (turn ? i < 2 || (i >= turn && i < since + 3) : i < Math.max(6, since + 3)); const rest = line.filter((_, i) => !shows(i)).length;
  const between = told.slice(2, turn); const days = since > 0 ? Math.floor((Math.min(...all.filter((r) => r.outcome === 'passed_on_rerun').map((r) => Date.parse(r.rerunAt))) - Date.parse(line[0].at)) / 864e5) : 0;
  const open = (e) => { const box = e.target.closest('.scroll'); const next = box.querySelector('tr[hidden]'); for (const tr of box.querySelectorAll('tr[hidden]')) tr.hidden = false; box.querySelector('.fold')?.remove(); box.querySelector('.all')?.remove(); next.querySelector('a')?.focus(); };
  return h('section', { class: 'history', 'aria-labelledby': 'history' }, h('div', { class: 'wide' },
    h('div', { class: 'aside' }, h('h2', { id: 'history' }, `${plural(branches(line), 'branch', 'branches')} hit the same failure`),
      h('p', {}, h('a', { class: 'test', href: `#/f/${items.find((x) => x.f === f)?.id}` }, f.test)),
      h('p', {}, told[0] === 'no_record' && 'The first one had nothing to go on.', since > 0 && told.slice(since).every((v) => v === 'seen_before') && (days > 1 ? ` For ${days} days nobody had proof. Then a rerun passed, and every later branch could be told.` : ' Once a rerun had passed, every later branch could be told.')),
      h('p', { class: 'quiet' }, 'Imported from the project’s GitHub history. The answers are what Known Red gives for that moment, not something an agent was told at the time.',
        f.repo === 'yugabyte/meko' && ' The tested project is Meko’s own code. Meko is also where Known Red keeps its memory.')),
    h('div', { class: 'scroll' }, h('table', { class: 'line' }, h('thead', {}, h('tr', {}, ['Failed on', 'Branch', 'Answer at that moment', 'Then'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, line.flatMap((r, i) => {
        const verdict = told[i]; const [mark, then] = did(r);
        const row = h('tr', { 'data-verdict': verdict, hidden: !shows(i) }, h('td', {}, day.format(new Date(r.at))), h('th', { scope: 'row' }, runOf(r, r.branch)),
          h('td', { class: 'said' }, h('span', { class: 'sign' }, shape(verdict), h('span', { class: 'word' }, SHORT[verdict]))), h('td', { class: 'did' }, h('span', {}, mark && h('i', { class: mark }), then)));
        return turn && i === turn && between.length ? [h('tr', { class: 'fold' }, h('td', { colspan: 4 }, `${between.length} more failures${new Set(between).size === 1 ? ', each with the same answer' : ''}`)), row] : [row];
      }))),
      rest > 0 && h('button', { type: 'button', class: 'second all', onclick: open }, `Show all ${line.length}`))));
}

/** What is in Meko for this one failure. The text is the memory itself, made by the code that saves it. */
function kept({ f }) {
  const all = byKey.get(keyFor(f)); const n = all.length; const proofs = all.filter((r) => r.outcome === 'passed_on_rerun').length; const logs = all.filter((r) => r.log).length; const cause = causeOf(f);
  const newest = all.reduce((a, b) => (a.at > b.at ? a : b));
  return h('section', { class: 'kept', 'aria-labelledby': 'kept' }, h('div', { class: 'wide' },
    h('div', { class: 'aside' }, h('h2', { id: 'kept' }, 'What Meko keeps'), h('p', {}, 'One case for this failure. Every branch and every agent adds to it and asks it, so nobody starts from zero.')),
    h('dl', {},
      h('div', {}, h('dt', {}, plural(n, 'failure')), h('dd', {}, 'One memory for each job that failed. The newest one, with its rerun:', h('q', {}, recordText(newest)))),
      h('div', {}, h('dt', {}, plural(proofs, 'passing rerun')), h('dd', {}, 'The proof. Without one, the answer is never “Seen before”.')),
      logs > 0 && h('div', {}, h('dt', {}, plural(logs, 'log part')), h('dd', {}, 'The failed part of the log, saved as a file, for when GitHub has deleted its own copy.')),
      cause && h('div', {}, h('dt', {}, '1 known cause'), h('dd', {}, cause.text)))));
}

/** What the December test had to reach, and what it reached. Used on the first page and on the result page. */
function marksOf({ marks, fresh, real }) { // met: true, false, or undefined when there was too little to decide
  const { seen_before: seen, no_record: none } = fresh.answers;
  const share = (a, b) => Math.round((a / b) * 100); const gap = share(seen.first, seen.rerun) - share(none.first, none.rerun);
  const track = (value, need) => h('div', { class: 'track-line', 'aria-hidden': 'true' }, h('i', { style: { width: `${value}%` } }), need !== undefined && h('b', { style: { left: `${need}%` } }));
  const line = (met, title, value, small, bar) => h('li', { 'data-met': String(met) }, h('p', { class: 'mark-title' }, title), h('p', { class: 'mark-value' }, h('strong', {}, value), h('span', {}, small)), bar, h('p', { class: 'mark-met' }, met === undefined ? 'Too few to tell' : met ? 'Reached' : 'Missed'));
  return h('ul', { class: 'marks' },
    line(share(seen.first, seen.rerun) >= marks.first && gap >= marks.better, 'Told “Seen before”, and the first rerun passed', percent(seen.first, seen.rerun), `${seen.first} of ${seen.rerun} jobs. Needed: ${marks.first}%, and ${marks.better} points more than “No earlier record”, which had ${percent(none.first, none.rerun)}.`, track(share(seen.first, seen.rerun), marks.first)),
    line(share(fresh.coverage.known, fresh.coverage.of) >= marks.coverage, 'Went red, then green, and Known Red already knew it', percent(fresh.coverage.known, fresh.coverage.of), `${fresh.coverage.known} of ${fresh.coverage.of} jobs. Needed: ${marks.coverage}%.`, track(share(fresh.coverage.known, fresh.coverage.of), marks.coverage)),
    line(real.wrong === 0, 'Real failures wrongly called “Seen before”', `${real.wrong} of ${real.of}`, `Needed: none. We knew these ${real.of} from an earlier test and asked them again, so they are not new. It is a small number.`),
    line(undefined, 'An outside server did not answer, and a rerun passed', `${fresh.connection.ever} of ${fresh.connection.rerun}`, `Needed: ${marks.connection}%. Four jobs are too few to say.`));
}

function home() {
  const x = example();
  const promise = (play) => h('header', { class: 'wide opening' }, h('h1', {}, 'A check went red. Did you break it?'),
    h('div', {}, h('p', {}, 'Known Red is a shared memory of failed checks, kept in Meko. A coding agent asks it before it changes any code.'), play && h('p', { class: 'actions' }, play, h('span', {}, 'or drag the line'))));
  const more = h('p', { class: 'actions' }, items.length > 0 && h('a', { class: 'button', href: '#/failures' }, `See all ${plural(items.length, 'failure')}`), h('a', { class: 'button plain', href: '#/try' }, 'Check a failure'));
  if (!x) {
    return h('div', { class: 'home' }, promise(), h('div', { class: 'wide' }, h('p', { class: 'lead' }, items.length ? 'No failure in this memory has a passing rerun on another branch yet, so there is no example to show here.'
      : 'This memory is empty. Fill it from a project’s recent history: node src/cli.js learn owner/repo'), more));
  }
  const { f } = x; const { play, wall: view } = wall({ h, shape, items, byKey, first: x, end: data.taken, words: FIELD });
  return h('div', { class: 'home' }, promise(play), view,
    story(x), kept(x),
    h('section', { class: 'told', 'aria-labelledby': 'told' }, h('div', { class: 'wide' },
      h('div', { class: 'aside' }, h('h2', { id: 'told' }, 'What the agent reads'),
        h('p', {}, 'Claude Code or Codex asks through one tool call. It gets this text back before it changes any code.'),
        causeOf(f)?.pr && h('p', {}, 'It also names the known cause and the pull request that fixes it. ', h('a', { href: causeOf(f).pr }, 'Read the fix on GitHub'), causeOf(f).merged > f.at ? `, merged ${day.format(new Date(causeOf(f).merged))}, after this failure.` : '.')),
      h('pre', {}, agentText(x)))),
    data.december && h('section', { class: 'honest', 'aria-labelledby': 'honest' }, h('div', { class: 'wide' },
      h('div', { class: 'aside' }, h('h2', { id: 'honest' }, 'Does it work? Not as well as we hoped'), h('p', {}, `We set four marks, then replayed ${num.format(data.december.fresh.jobs)} red jobs from December. It missed two.`), h('p', {}, h('a', { href: '#/proof' }, 'See the whole result'))),
      marksOf(data.december))),
    h('div', { class: 'wide last' }, more));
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
  const wrong = n(real, 'seen_before'); const { december: dec, blind } = data; const seen = dec?.fresh.answers.seen_before; const none = dec?.fresh.answers.no_record;
  const limits = h('h2', { tabindex: '-1' }, 'What these tests do not show');
  return h('div', { class: 'page' }, h('h1', {}, 'Known Red missed two of its four marks'),
    dec && [h('p', { class: 'lead' }, `We replayed every red job of four public projects in December, in time order. ${num.format(dec.fresh.jobs)} of them we had never looked at, and the results below count only those, unless they say otherwise. The marks were written down before any of those logs was read.`),
      marksOf(dec),
      h('section', { class: 'block' }, h('h2', {}, 'What that taught us'),
        h('p', {}, `“Seen before” finds the failures that come back most, and those also fail their reruns more often. Of the ${seen.rerun - seen.first} jobs that were red again, ${seen.ever - seen.first} still passed later on the same commit. Known Red used to say “red again means it is yours”. That was wrong. Now it says that it proves nothing, and it shows how often the first rerun passed.`),
        h('p', {}, `Nearly every job that people rerun passes in the end: ${seen.ever} of ${seen.rerun} with “Seen before”, ${none.ever} of ${none.rerun} with “No earlier record”. People rerun what already looks flaky to them, so this test can hardly tell the two answers apart.`))],
    blind && h('section', { class: 'block' }, h('h2', {}, 'A test that is still running'),
      h('p', {}, `A job on GitHub answers new red checks of these projects before anybody reruns them, and saves each answer in public. So far: ${plural(blind.answers, 'answer')} since ${day.format(new Date(blind.since))}, ${blind.scored ? `${plural(blind.scored, 'job')} rerun` : 'and none of those jobs has been rerun yet, so there is no score'}. The result comes on 10 January, whatever it is. `, h('a', { href: 'https://github.com/yadnyeshkolte/known-red/blob/main/docs/LIVE.md', target: '_blank', rel: 'noreferrer' }, 'Read the rules'))),
    h('section', { class: 'block' }, h('h2', {}, `An earlier, smaller test: ${n(flaky, 'seen_before')} of ${flaky.length} flaky failures recognised, ${wrong} of ${real.length} real ones excused`),
      h('p', {}, 'These failures were picked and checked by hand. Each one could only see failures that started before it.')),
    h('p', {}, h('button', { class: 'link', type: 'button', onclick: () => { limits.focus({ preventScroll: true }); limits.scrollIntoView({ block: 'start' }); } }, 'Read what these tests do not show')),
    h('section', { class: 'block bars' }, bar(`${flaky.length} flaky failures: GitHub shows the same commit red, then green on a rerun`, flaky), bar(`${real.length} real failures: fixed by changing the code or the test`, real)),
    h('section', { class: 'block' }, h('h2', {}, 'Does it save an agent work? With a useful record, yes. Without one, it adds work.'),
      h('p', { class: 'quiet' }, 'Codex (gpt-6.3-astra) chose the next step for 38 of these failures, once from scratch and once with Known Red. A useful record means a rerun that passed, or main broken the same way.'),
      h('div', { class: 'scroll' }, h('table', { class: 'agents' }, h('thead', {}, h('tr', {}, ['Failures', 'Good next steps', 'Steps taken', 'Tokens', 'Time'].map((t, i) => h('th', { scope: 'col', class: i ? 'n' : '' }, t)))),
        h('tbody', {}, data.agents.map((r) => h('tr', {}, h('th', { scope: 'row' }, { useful: `${r.failures} with a useful record`, other: `${r.failures} without one`, all: `All ${r.failures}` }[r.group]),
          [`${r.good[0]} to ${r.good[1]}`, `${r.steps[0]} to ${r.steps[1]}`, more(r.tokens), more(r.time)].map((t) => h('td', { class: 'n' }, t))))))),
      h('p', { class: 'quiet' }, 'In each pair, the first number is from scratch and the second is with Known Red. Most tokens were cached, which makes them cheaper: without the cached part it is ', `${more(data.agents[0].uncached)} with a useful record and ${more(data.agents[1].uncached)} without. One model, one run per case, and only the decision was timed. The test ran before log parts were saved.`)),
    h('section', { class: 'block' }, limits, h('ul', { class: 'limits' },
      dec && h('li', {}, `December: ${num.format(dec.fresh.answers['not readable'].jobs)} of ${num.format(dec.fresh.jobs)} red jobs had a log without a failed test that Known Red can read, such as a build or lint error. It says nothing about those.`),
      dec && h('li', {}, 'December: only jobs that somebody chose to rerun can be scored.'),
      h('li', {}, 'The smaller test: the flaky cases were chosen because the same test had failed on another branch before. Many flaky failures have no earlier record, and Known Red cannot help with those.'),
      h('li', {}, `${real.length} real failures is a small number. They were labelled by reading each fix, with no second reviewer. Only ${real.length - n(real, 'no_record')} had failed the same way on another branch before, so the risky case is barely tested.`),
      h('li', {}, 'The smaller test was not blind. The log reader was corrected while looking at these same failures, which moved the result from 15 to 16.'),
      h('li', {}, 'The replay treats a rerun result as known from the moment its run started. In real use it is known a little later.'),
      h('li', {}, 'Matching is exact on purpose. An earlier, looser version recognised more flaky failures but also excused a real one, so it was dropped.'))));
}

/* ---- pages ---- */
const TITLES = { home: 'Known Red', failures: 'Failures, Known Red', try: 'Check a failure, Known Red', proof: 'Does it work? Known Red' };
let shown;
function route() {
  const [path, query] = location.hash.split('?'); const [, page = '', id] = path.split('/');
  if (page === 'failures') { const p = new URLSearchParams(query); for (const k of ['q', 'repo', 'answer']) state[k] = p.get(k) ?? ''; }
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
const FORM = 2; // the form of data.json that this page can read, the same number as in src/server.js
/** Tries again when the connection drops, and in the minute after an update, when the old data can still come with the new page. */
async function load(tries = 0) {
  let found;
  try { const res = await fetch('data.json', tries ? { cache: 'reload' } : {}); if (res.ok) found = await res.json(); } catch { /* below */ }
  if (found?.form !== FORM) { if (tries === 4) throw new Error(); await new Promise((r) => setTimeout(r, 500 * 2 ** tries)); return load(tries + 1); }
  data = found; prepare();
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
load().then(route, () => app.replaceChildren(h('p', { class: 'loading' }, 'The failure history could not be read. Check your connection and load the page again. If you run this yourself, the terminal shows the reason.')));

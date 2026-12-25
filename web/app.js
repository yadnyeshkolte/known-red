import { decide, worst, sameFailure, keyOf, VERDICTS } from './lib/match.js';
import { parseLog } from './lib/parse.js';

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
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const full = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const runLink = (f) => (/^[\w.-]+\/[\w.-]+$/.test(f.repo) && /^[1-9]\d*$/.test(f.run) ? `https://github.com/${f.repo}/actions/runs/${f.run}` : null);
const safeLink = (u) => (/^https:\/\/github\.com\//.test(u ?? '') ? u : null);
const RERUN = { passed_on_rerun: 'A rerun of the same commit passed', failed_again: 'A rerun failed again', none: 'No rerun recorded' };
const SHORT = { seen_before: 'Seen before', main_broken: 'Main is broken', seen_unproven: 'Not proven flaky', failed_again: 'Red again', no_record: 'No earlier record' };

let data; let items = []; let byId = new Map();
const state = { repo: '', verdict: '' };

function prepare() {
  const seen = new Map();
  // One line per test and commit: the same failure in five jobs of one run is one question.
  for (const f of [...data.failures].sort((a, b) => (a.at < b.at ? 1 : -1))) {
    const id = `${keyOf(f)}-${f.sha.slice(0, 8)}`;
    const old = seen.get(id);
    if (old) { old.jobs.add(f.job); if (f.outcome === 'passed_on_rerun') old.f = f; } else seen.set(id, { id, f, jobs: new Set([f.job]) });
  }
  const groups = Map.groupBy(data.failures, keyOf);
  items = [...seen.values()].map((x) => ({ ...x, d: decide(x.f, groups.get(keyOf(x.f))) }));
  byId = new Map(items.map((x) => [x.id, x]));
}

const causeOf = (f) => data.causes.find((c) => sameKey(c, f));
const sameKey = (c, f) => c.key === keyOf(f);

/* ---- branch map ---- */
function branchMap(f, d) {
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
    h('h3', {}, 'Where this exact failure has been'),
    h('div', { class: 'map' },
      h('div', { class: 'legend' }, h('span', {}, h('i', { class: 'red' }), 'Failed'), h('span', {}, h('i', { class: 'red' }), h('i', { class: 'join', style: { marginInline: '-.45rem' } }), h('i', { class: 'green' }), 'Failed, then the same commit passed on a rerun')),
      h('ul', {}, lane(f.branch, [mark(f, true)], true), shown.map(([name, rows]) => lane(name, once(rows).map((r) => mark(r))))),
      d.earlier.length > 0 && h('div', { class: 'axis' }, h('span'), h('div', {}, h('span', {}, day.format(start)), h('span', {}, day.format(end)))),
      lanes.size > shown.length && h('p', { class: 'quiet' }, `${plural(lanes.size - shown.length, 'more branch', 'more branches')} in the table below.`)),
    d.earlier.length > 0 && h('details', {}, h('summary', {}, 'Show as a table'), h('div', { class: 'scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, ['Branch', 'Failed at (UTC)', 'Job', 'Rerun', 'Run'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, d.earlier.map((r) => h('tr', {}, h('td', {}, r.branch), h('td', {}, full.format(new Date(r.at))), h('td', {}, r.job), h('td', {}, RERUN[r.outcome] ?? RERUN.none), h('td', {}, h('a', { href: runLink(r), target: '_blank', rel: 'noreferrer' }, 'Open')))))))));
}

function answerBox(d) {
  return h('section', { class: 'answer', 'data-verdict': d.verdict }, h('h2', {}, d.title), h('p', { class: 'advice' }, d.advice), h('p', { class: 'reason' }, d.reason));
}

function causeBlock(cause, f) {
  if (!cause) return null;
  const merged = cause.merged && f && cause.merged < f.at;
  return h('section', { class: 'block' }, h('h3', {}, 'Known cause'), h('div', { class: 'fix' }, h('p', {}, cause.text),
    safeLink(cause.pr) && h('p', {}, h('a', { href: cause.pr, target: '_blank', rel: 'noreferrer' }, 'Read the fix on GitHub'),
      cause.merged && `, merged ${day.format(new Date(cause.merged))}.${merged ? ' That was before this failure, so check that your branch has it.' : ' That was after this failure.'}`)));
}

function detail(x) {
  if (!x) return h('section', { class: 'detail', id: 'detail' }, h('p', { class: 'loading' }, 'Pick a failure to see whose it is.'));
  const { f, d, jobs } = x;
  const later = { passed_on_rerun: 'Afterwards, a rerun of this commit passed. That is now proof for the next branch.', failed_again: 'Afterwards, a rerun of this commit failed again.' }[f.outcome];
  return h('section', { class: 'detail', id: 'detail', tabindex: '-1' },
    h('a', { class: 'back', href: '#/' }, 'Back to all failures'),
    h('div', { class: 'what' }, h('h1', {}, f.test), h('p', {}, `${f.repo}, branch ${f.branch}, `, h('a', { href: runLink(f), target: '_blank', rel: 'noreferrer' }, `run on ${day.format(new Date(f.at))}`), jobs.size > 1 && `, in ${jobs.size} jobs`)),
    answerBox(d),
    branchMap(f, d),
    d.verdict !== 'no_record' && causeBlock(causeOf(f), f),
    h('section', { class: 'block' }, h('h3', {}, 'The error that was matched'), h('pre', {}, f.error)),
    later && h('section', { class: 'block' }, h('h3', {}, 'What happened next'), h('p', {}, later)));
}

function failures(id) {
  const repos = [...new Set(items.map((x) => x.f.repo))].sort();
  const pick = (label, key, options) => h('label', {}, label, h('select', { 'data-filter': key, onchange: (e) => { state[key] = e.target.value; draw(); box.querySelector(`[data-filter=${key}]`).focus(); } },
    options.map(([v, t]) => h('option', { value: v, selected: state[key] === v }, t))));
  const box = h('div', { class: `split${id ? ' open' : ''}` });
  const draw = () => {
    const list = items.filter((x) => (!state.repo || x.f.repo === state.repo) && (!state.verdict || x.d.verdict === state.verdict));
    const current = id ? byId.get(id) : matchMedia('(min-width: 761px)').matches ? list[0] : null;
    const old = box.querySelector('.rows')?.scrollTop;
    const rows = h('ul', { class: 'rows' }, list.map((x) => h('li', {}, h('a', { href: `#/f/${x.id}`, 'aria-current': x === current && 'true', 'data-verdict': x.d.verdict },
      h('span', { class: 'name' }, x.f.test), h('span', { class: 'meta' }, h('span', { class: 'word' }, SHORT[x.d.verdict]), h('span', {}, `${x.f.repo.split('/')[1]}, ${day.format(new Date(x.f.at))}`))))));
    box.replaceChildren(h('section', { class: 'list', 'aria-label': 'Failures' },
      h('div', { class: 'filters' }, pick('Repository', 'repo', [['', 'All'], ...repos.map((r) => [r, r])]), pick('Answer', 'verdict', [['', 'All'], ...Object.keys(VERDICTS).filter((v) => items.some((x) => x.d.verdict === v)).map((v) => [v, SHORT[v]])])),
      h('p', { class: 'count', role: 'status' }, list.length ? `${plural(list.length, 'failure')}, newest first` : 'No failure fits both filters. Set one back to All.'), rows), detail(current));
    if (old !== undefined) rows.scrollTop = old;
    rows.querySelector('[aria-current]')?.scrollIntoView({ block: 'nearest' });
  };
  draw();
  return box;
}

/* ---- check a failure ---- */
function results(list, cause) {
  const w = worst(list.map((x) => x.d));
  return h('div', {}, list.length > 1 && h('p', { class: 'lead' }, `${list.length} tests failed. For the whole run: ${w.advice}`),
    list.map(({ f, d, c }) => h('div', { class: 'result' }, h('p', { class: 'name' }, f.test), answerBox(d), d.earlier.length > 0 && branchMap(f, d), d.verdict !== 'no_record' && causeBlock(c ?? cause?.(f), f), h('section', { class: 'block' }, h('h3', {}, 'The error that was matched'), h('pre', {}, f.error || 'None found in the log.')))));
}

const SAMPLE = { repo: 'yugabyte/meko', branch: 'my-branch', log: '--- FAIL: TestFirstStartMovesAgentsBackOnce (2.12s)\n    agent_test.go:376: the second start moved Kiro CLI again: {"mcpServers": {"meko": {\nFAIL' };
function tryPage() {
  const out = h('div', { 'aria-live': 'polite' });
  const problem = (t) => out.replaceChildren(h('p', { class: 'problem' }, t));
  const repos = [...new Set(items.map((x) => x.f.repo))].sort();
  const repo = h('select', { id: 'repo' }, repos.map((r) => h('option', { value: r }, r)));
  const branch = h('input', { id: 'branch', value: 'my-branch', autocomplete: 'off', spellcheck: 'false' });
  const log = h('textarea', { id: 'log', spellcheck: 'false', placeholder: '--- FAIL: TestName (0.06s)\n    name_test.go:12: what went wrong' });
  const checkLog = (e) => {
    e?.preventDefault();
    const found = parseLog(log.value);
    if (!log.value.trim()) return problem('Paste the part of the log that shows the failed test.');
    if (!found.length) return problem('No failed test found. Include the line that starts with "--- FAIL", "FAIL" or "FAILED", and the lines around it.');
    const at = new Date().toISOString();
    out.replaceChildren(results(found.slice(0, 25).map((t) => { const f = { ...t, repo: repo.value, branch: branch.value.trim() || 'my-branch', sha: 'pasted', run: 0, job: 'pasted log', at, outcome: 'none' }; return { f, d: decide(f, data.failures.filter((r) => sameFailure(r, f))) }; }), causeOf));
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
      out.replaceChildren(r.unread.length || r.notChecked ? h('p', { class: 'problem' }, 'Not every failure could be checked. Treat this run as yours.') : '', results(r.results.map((x) => ({ f: x.failure, d: x, c: x.cause }))));
      load();
    } catch { problem('The local server did not answer. Is "npm start" still running?'); } finally { go.disabled = false; go.textContent = 'Check this run'; }
  };
  return h('div', { class: 'page' }, h('h1', {}, 'Is this red yours?'),
    data.live
      ? [h('p', { class: 'lead' }, 'Give a failed GitHub Actions run. The answer and its reasoning are saved in Meko for the next agent.'),
        h('form', { class: 'form', onsubmit: checkLink }, h('div', { class: 'field' }, h('label', {}, 'Link to the failed run', link)), go)]
      : h('p', { class: 'lead' }, 'Paste a failed log. It is checked in your browser against the saved history and is not sent anywhere.'),
    h('section', { class: 'block' }, data.live && h('h3', {}, 'Or paste a log'),
      h('form', { class: 'form', onsubmit: checkLog }, h('div', { class: 'pairs' }, h('div', { class: 'field' }, h('label', {}, 'Repository', repo)), h('div', { class: 'field' }, h('label', {}, 'Your branch', branch))),
        h('div', { class: 'field' }, h('label', {}, 'Failed log (Go, Vitest, Jest or pytest)', log)),
        h('div', {}, h('button', {}, 'Check this log'), ' ', h('button', { class: 'plain', type: 'button', style: { marginLeft: '1rem' }, onclick: () => { repo.value = SAMPLE.repo; branch.value = SAMPLE.branch; log.value = SAMPLE.log; checkLog(); } }, 'Try a real one')))), out);
}

/* ---- proof ---- */
const FILL = { seen_before: 'var(--passed)', main_broken: '#b5750a', seen_unproven: '#5269c4', no_record: '#a3adc0', failed_again: 'var(--failed)' };
function proof() {
  const part = (truth) => data.test.filter((t) => t.truth === truth);
  const flaky = part('flaky'); const real = part('real');
  const n = (l, v) => l.filter((t) => t.verdict === v).length;
  const bar = (title, list) => {
    const parts = ['seen_before', 'main_broken', 'seen_unproven', 'no_record'].map((v) => [v, n(list, v)]).filter(([, c]) => c);
    return h('div', {}, h('h3', {}, title), h('div', { class: 'bar', role: 'img', 'aria-label': parts.map(([v, c]) => `${SHORT[v]}: ${c}`).join(', ') }, parts.map(([v, c]) => h('i', { style: { flex: c, background: FILL[v] }, 'data-tip': `${SHORT[v]}: ${c} of ${list.length}` }))),
      h('div', { class: 'parts' }, parts.map(([v, c]) => h('span', {}, h('i', { class: 'sw', style: { background: FILL[v] } }), `${SHORT[v]}: ${c}`))));
  };
  const wrong = n(real, 'seen_before');
  return h('div', { class: 'page' }, h('h1', {}, `${wrong} of ${real.length} real failures excused, ${n(flaky, 'seen_before')} of ${flaky.length} flaky ones recognised`),
    h('p', { class: 'lead' }, 'This replays real CI failures from four public projects in time order. Each one could only see failures that started before it.'),
    h('section', { class: 'block bars' }, bar(`${flaky.length} flaky failures: GitHub shows the same commit red, then green on a rerun`, flaky), bar(`${real.length} real failures: fixed by changing the code or the test`, real)),
    h('section', { class: 'block' }, h('h3', {}, 'What this does not show'), h('ul', { class: 'limits' },
      h('li', {}, 'The flaky cases were chosen because the same test had failed on another branch before. Many flaky failures have no earlier record, and Known Red cannot help with those.'),
      h('li', {}, `${real.length} real failures is a small number. They were labelled by reading each fix, with no second reviewer. Only ${real.length - n(real, 'no_record')} had failed the same way on another branch before, so the risky case is barely tested.`),
      h('li', {}, 'This is not a blind test. The log reader was corrected while looking at these same failures, which moved the result from 15 to 16.'),
      h('li', {}, 'The replay treats a rerun result as known from the moment its run started. In real use it is known a little later.'),
      h('li', {}, 'Matching is exact on purpose. An earlier, looser version recognised more flaky failures but also excused a real one, so it was dropped.'))));
}

/* ---- pages ---- */
function route() {
  const [, page = '', id] = location.hash.split('/');
  const name = { try: 'try', proof: 'proof' }[page] ?? 'failures';
  for (const a of document.querySelectorAll('[data-page]')) {
    if (a.dataset.page === name) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  tip.hidden = true;
  const top = document.querySelector('.rows')?.scrollTop;
  app.replaceChildren(name === 'try' ? tryPage() : name === 'proof' ? proof() : failures(page === 'f' ? id : undefined));
  if (top) { const r = document.querySelector('.rows'); if (r) r.scrollTop = top; }
  if (!matchMedia('(min-width: 761px)').matches || name !== 'failures') scrollTo(0, 0);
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

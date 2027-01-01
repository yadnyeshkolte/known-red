// The room: the board stays, the desk beside it changes. The address says what lies on the desk.
import { asOf, decide, worst, sameFailure, keyOf } from './lib/match.js';
import { parseLog } from './lib/parse.js';
import { recordText, report } from './lib/report.js';
import { board, sizeOf } from './board.js';
import { insideMeko } from './inside.js';
import { marksMissed, proof } from './proof.js';
import { branches, day, h, num, plural, runOf, safeLink, shape, SHORT, sign } from './ui.js';

const desk = document.getElementById('desk'); const stage = document.getElementById('stage'); const tip = document.getElementById('tip');
const keyFor = (f) => f.key ??= keyOf(f); // records from Meko bring their key, a pasted failure does not
const phone = matchMedia('(max-width: 1000px)');

let data; let items = []; let byId = new Map(); let byKey = new Map(); let lamps = new Map(); // key: the lamp on the board
let room; let start; let stop; let changed = () => {}; // what the desk does when the day changes
const state = { repo: '', answer: '', q: '', rows: 100 };

function prepare() {
  const seen = new Map();
  // One line per test and commit: the same failure in five jobs of one run is one question.
  for (const f of [...data.failures].sort((a, b) => (a.at < b.at ? 1 : -1))) {
    const id = `${keyFor(f)}-${f.sha.slice(0, 8)}`; const old = seen.get(id);
    if (old) { old.records.push(f); if (f.outcome === 'passed_on_rerun') old.f = f; } else seen.set(id, { id, f, records: [f] });
  }
  byKey = Map.groupBy(data.failures, keyFor); items = [...seen.values()]; byId = new Map(items.map((x) => [x.id, x]));
  for (const x of items) { x.t = Date.parse(x.f.at); x.key = keyFor(x.f); x.greenAt = Math.min(...x.records.filter((r) => r.outcome === 'passed_on_rerun').map((r) => Date.parse(r.rerunAt ?? r.at))); }
  lamps = new Map([...Map.groupBy(items, (x) => x.key)].map(([key, list]) => { list.sort((a, b) => a.t - b.t); const n = branches(list.map((x) => x.f)); const f = list.at(-1).f; return [key, { key, list, repo: f.repo, test: f.test, error: f.error, name: lastPart(f.test), branches: n, size: sizeOf(n), steps: data.lives[key] ?? [] }]; }));
  stop = Date.parse(data.taken); start = items.length ? Math.floor(Math.min(...items.map((x) => x.t)) / 864e5) * 864e5 : stop - 30 * 864e5;
}
const lastPart = (test) => test.split(' > ').at(-1);
/** A long name may break after a slash, so that no word is cut in two. */
const softly = (t) => t.split(/(?<=\/)/).flatMap((p, i) => (i ? [h('wbr'), p] : [p]));
const pathOf = (test) => { const cut = test.lastIndexOf(' > '); return cut > 0 ? test.slice(0, cut) : ''; };
const causeOf = (f) => data.causes.find((c) => c.key === keyFor(f));
/** What a branch that nobody has seen before would be told about this failure at one moment. */
const askAt = (key, t) => decide({ ...byKey.get(key)[0], branch: '\0your branch', sha: '\0now', at: new Date(t + 1000).toISOString(), attempt: 1 }, asOf(byKey.get(key), new Date(t).toISOString()));

/* ---- the room ---- */
function build() {
  const readout = h('dl', { class: 'readout' }); const by = h('span'); const cells = {};
  const cell = (key, icon, words) => { const n = h('dd'); cells[key] = n; return h('div', { 'data-verdict': key }, h('dt', {}, icon, words), n); };
  readout.append(h('div', { class: 'by' }, h('dt', {}, 'Replayed to'), h('dd', {}, by)), cell('seen_unproven', shape('seen_unproven'), 'Not proven flaky'), cell('seen_before', shape('seen_before'), 'Seen before'), cell('main_broken', shape('main_broken'), 'Main is broken'), cell('later', h('i', { class: 'socket' }), 'Not yet failed'), cell('today', h('i', { class: 'red' }), 'Red that day'));
  room = board({ h, lamps: [...lamps.values()], start, stop, on: {
    pick: (lamp) => { const x = lamp.list.findLast((m) => m.t <= room.now); if (x) stay = true; go(`#/f/${(x ?? lamp.list[0]).id}`); },
    day: (now, done) => { const n = room?.count(); by.textContent = day.format(now); if (n) for (const k of Object.keys(cells)) cells[k].textContent = num.format(n[k]); changed(now, done); },
    words: (lamp, v, now) => `${SHORT[v]}. Failed on ${plural(branches(lamp.list.filter((m) => m.t <= now).map((m) => m.f)), 'branch', 'branches')} so far.`,
    target: () => { const el = desk.querySelector('.takes'); if (!el || phone.matches) return null; const r = el.getBoundingClientRect(); return Math.max(r.top, desk.getBoundingClientRect().top) + 34 - room.box.getBoundingClientRect().top; },
  } });
  stage.querySelector('.live')?.remove();
  stage.append(h('div', { class: 'live' }, readout, room.box));
}
let stay = false; // a lamp was picked: keep the day on the board
const go = (to) => { if (location.hash === to) route(); else location.hash = to; };
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The answer as one field of colour. The route on the board ends here. */
function field(d, before, more) {
  return h('section', { class: 'field takes', 'data-verdict': d.verdict }, h('p', { class: 'asked' }, before), h('h3', { class: SHORT[d.verdict].length > 12 && 'long' }, shape(d.verdict), h('span', {}, SHORT[d.verdict])), h('p', { class: 'do' }, d.advice), h('p', {}, d.reason), more);
}

/* ---- five red checks: the visitor answers the question first ---- */
const shift = { cases: [], i: 0, calls: [] };
function draw() {
  const cases = data.shift.map((c) => ({ ...c, x: byId.get(`${c.key}-${c.sha.slice(0, 8)}`) })).filter((c) => c.x); const wide = (c) => lamps.get(c.key).branches;
  // The first one is always the failure that hit the most branches. The rest are random, but every answer comes up: three of these four get one that has not come up yet.
  const first = shift.cases[0] ?? [...cases].sort((a, b) => wide(b) - wide(a) || (a.x.f.test < b.x.f.test ? -1 : 1))[0]; const again = shift.calls.length > 0; const old = new Set(again ? shift.cases.map((c) => c.key) : [first?.key]);
  const order = cases.map((c) => [Math.random(), c]).sort((a, b) => a[0] - b[0]).map(([, c]) => c); const pool = [...new Map(order.filter((c) => !old.has(c.key)).toReversed().map((c) => [c.key, c])).values()].reverse(); // no failure twice
  const picks = again ? [] : [first].filter(Boolean); for (const v of ['no_record', 'seen_unproven', 'main_broken', 'seen_before']) if (!picks.some((c) => said(c).verdict === v)) { const c = pool.find((p) => !picks.includes(p) && said(p).verdict === v); if (c) picks.push(c); }
  const rest = [...picks.slice(again ? 0 : 1), ...pool.filter((c) => !picks.includes(c))].slice(0, again ? 5 : 4).sort((a, b) => order.indexOf(a) - order.indexOf(b));
  Object.assign(shift, { cases: again ? rest : [first, ...rest].filter(Boolean), i: 0, calls: [], of: cases.length });
}
const said = (c) => { const { f } = c.x; return decide({ ...f, attempt: 1 }, asOf(byKey.get(c.key), f.at)); };
function tally() {
  return h('ol', { class: 'tally', 'aria-label': 'Your calls' }, shift.cases.map((c, i) => { const call = shift.calls[i]; const right = call && call === c.truth;
    return h('li', { 'data-call': call ? (right ? 'right' : 'wrong') : i === shift.i ? 'now' : 'open' }, h('span', {}, call ? (right ? 'Right' : 'Wrong') : i + 1)); }));
}
function shiftPane() {
  if (!shift.cases.length) draw();
  if (shift.i >= shift.cases.length) return score();
  const c = shift.cases[shift.i]; const { f } = c.x; const call = shift.calls[shift.i]; const n = shift.cases.length;
  const what = [h('p', { class: 'asked' }, `Red check ${shift.i + 1} of ${n}`), h('h2', {}, pathOf(f.test) && h('span', { class: 'path' }, pathOf(f.test)), h('span', { class: lastPart(f.test).length > 46 && 'much' }, ...softly(lastPart(f.test)))), h('p', { class: 'where' }, `${f.repo}, branch ${f.branch}, ${day.format(c.x.t)}`)];
  if (!call) {
    const answer = (truth) => () => { shift.calls[shift.i] = truth; route(); desk.querySelector('.outcome')?.focus({ preventScroll: true }); };
    return [h('section', { class: 'field takes call', 'data-verdict': 'call' }, what, h('pre', {}, f.error),
      h('div', { class: 'choice' }, h('button', { type: 'button', onclick: answer('real') }, h('i', { class: 'red' }), h('b', {}, 'I broke it'), ' Fix the code'), h('button', { type: 'button', onclick: answer('flaky') }, h('i', { class: 'green' }), h('b', {}, 'Not me'), ' Rerun it'))),
    h('div', { class: 'under' }, tally(), h('p', { class: 'quiet' }, `A real failure from a public project, and we know how it ended. It is one of ${shift.of} that we checked by hand.`))];
  }
  const right = call === c.truth; const flaky = c.truth === 'flaky'; const d = said(c);
  return [h('section', { class: 'outcome', tabindex: '-1', 'data-right': String(right) }, h('p', { class: 'asked' }, `Red check ${shift.i + 1} of ${n}: ${lastPart(f.test)}`),
    h('h2', {}, right ? (flaky ? 'Right. It was flaky.' : 'Right. It was real.') : flaky ? 'This one was flaky.' : 'This one was real.'),
    h('p', {}, flaky ? 'The same commit passed on a rerun, with nothing changed. So this change did not break it, but the test or the code can still have a fault that shows up now and then. ' : 'It was fixed by changing the code or the test. ', runOf(f, 'See the run on GitHub'))),
  field(d, 'Known Red, asked at that moment, says'),
  h('div', { class: 'under' }, h('p', { class: 'actions' }, h('button', { type: 'button', onclick: () => { shift.i++; route(); desk.scrollTop = 0; (desk.querySelector('.choice button') ?? desk.querySelector('h2'))?.focus({ preventScroll: true }); } }, shift.i + 1 < n ? 'Next red check' : 'See how you did'), h('a', { class: 'button plain', href: `#/f/${c.x.id}` }, 'Everything about it')), tally(), shift.i === 0 && wideOf(c) && h('p', { class: 'quiet' }, `Of the ${shift.of} cases, we open with the one that hit the most branches. The others are random, chosen so that every answer comes up.`))];
}
const wideOf = (c) => lamps.get(c.key).branches === Math.max(...data.shift.map((x) => lamps.get(x.key)?.branches ?? 0));
function score() {
  const all = shift.cases.map((c, i) => ({ c, call: shift.calls[i], d: said(c) })); const right = all.filter((x) => x.call === x.c.truth).length;
  const flaky = all.filter((x) => x.c.truth === 'flaky'); const real = all.filter((x) => x.c.truth === 'real'); const proof = flaky.filter((x) => x.d.verdict === 'seen_before').length; const wrong = real.filter((x) => x.d.verdict === 'seen_before').length;
  return [h('section', { class: 'outcome' }, h('p', { class: 'asked' }, 'Five red checks'), h('h2', { tabindex: '-1' }, `You called ${right} of ${all.length}`), h('p', {}, 'An error text alone does not say whether it is your fault. That is why a memory of what happened elsewhere helps.')),
    h('ul', { class: 'calls' }, all.map(({ c, call, d }) => h('li', {}, h('a', { href: `#/f/${c.x.id}` }, lastPart(c.x.f.test)), h('dl', {}, h('div', {}, h('dt', {}, 'It was'), h('dd', {}, c.truth)), h('div', {}, h('dt', {}, 'You said'), h('dd', { 'data-right': String(call === c.truth) }, call, call === c.truth ? ', right' : ', wrong')), h('div', {}, h('dt', {}, 'Known Red'), h('dd', {}, sign(d.verdict))))))),
    h('div', { class: 'under' }, h('p', {}, flaky.length > 0 && `Known Red had proof for ${proof} of the ${flaky.length} flaky ${flaky.length === 1 ? 'one' : 'ones'}. `, real.length > 0 && `It excused ${wrong || 'none'} of the ${real.length} real ${real.length === 1 ? 'one' : 'ones'}. `, 'Without proof it says so, and the call stays yours. The five were chosen to show every answer, so this is not a hit rate.'),
      h('p', { class: 'actions' }, h('button', { type: 'button', onclick: () => { draw(); route(); desk.scrollTop = 0; } }, 'Take five more'), h('a', { class: 'button plain', href: '#/proof' }, 'Does it work?')))];
}

/* ---- one failure ---- */
/** The agent's text for this failure, made by the same report() that the command line and the agent tools use. */
const agentText = (f, d, jobs) => report({ results: [{ failure: f, ...d, jobs, cause: d.verdict === 'no_record' ? undefined : causeOf(f) }], unread: [], red: ['this test'], answer: d });

function failurePane(x) {
  if (!x) return [h('div', { class: 'under' }, h('h2', {}, 'This failure is not in the memory'), h('p', {}, h('a', { href: '#/failures' }, 'See all failures')))];
  const lamp = lamps.get(x.key); const { f } = x; const holder = h('div'); const text = h('pre'); const all = byKey.get(x.key); let last = '';
  const fill = (now, done) => {
    const d = askAt(x.key, now); const mark = `${d.verdict} ${d.reason} ${day.format(now)}`;
    if (mark !== last) { last = mark; const past = lamp.list.filter((m) => m.t <= now); holder.replaceChildren(field(d, `If it failed on your branch on ${day.format(now)}, the answer is`, h('p', { class: 'life' }, past.length ? `Failed ${past.length === 1 ? 'once' : `${past.length} times`} on ${plural(branches(past.map((m) => m.f)), 'branch', 'branches')} by then.` : 'It had not failed yet.'))); }
    if (done !== false) text.textContent = agentText(f, d);
  };
  changed = (now, done) => fill(now, Boolean(done)); fill(room.now);
  const cause = causeOf(f); const proofs = all.filter((r) => r.outcome === 'passed_on_rerun').length; const logs = all.filter((r) => r.log).length; const newest = all.reduce((a, b) => (a.at > b.at ? a : b));
  return [h('header', { class: 'what' }, h('a', { class: 'back', href: listLink() }, 'All failures'), h('h2', { tabindex: '-1' }, pathOf(f.test) && h('span', { class: 'path' }, pathOf(f.test)), h('span', { class: lastPart(f.test).length > 46 && 'much' }, ...softly(lastPart(f.test)))), h('p', {}, f.repo)), holder,
    history_(lamp, x),
    h('section', { class: 'block' }, h('h3', {}, 'What an agent reads'), h('p', { class: 'quiet' }, 'Claude Code or Codex asks through one tool call and gets this text back, before it changes any code.'), text),
    cause && h('section', { class: 'block' }, h('h3', {}, 'Known cause'), h('p', {}, cause.text), cause.by && h('p', { class: 'quiet' }, `Found by ${cause.by}, approved by a person.`), safeLink(cause.pr) && h('p', {}, h('a', { href: cause.pr, target: '_blank', rel: 'noreferrer' }, 'Read the fix on GitHub'), cause.merged && `, merged ${day.format(new Date(cause.merged))}.`), cause.pr && !safeLink(cause.pr) && h('p', { class: 'quiet' }, `The fix was pull request ${cause.pr.split('/').pop()}. GitHub no longer shows this repo.`)),
    h('section', { class: 'block' }, h('h3', {}, 'The error that is matched'), h('pre', {}, f.error)),
    h('section', { class: 'block' }, h('h3', {}, 'What Meko keeps about it'), h('p', {}, `${plural(all.length, 'record')}, one for each job that failed${proofs ? `, and ${plural(proofs, 'passing rerun')} as proof` : '. No rerun has passed, so there is no proof'}${logs ? `. ${plural(logs, 'log part')} saved as ${logs === 1 ? 'a file' : 'files'}, for when GitHub has deleted its own copy` : ''}. Every branch and every agent adds to the same case. `, h('a', { href: '#/meko' }, 'See one case inside Meko'), '. The newest record:'), h('pre', {}, recordText(newest)))];
}

/** Every time this failure happened: what the memory could answer at that moment, and what the rerun then did. */
function history_(lamp, x) {
  const line = lamp.list; const all = byKey.get(lamp.key); const told = line.map((m) => decide({ ...m.f, attempt: 1 }, asOf(all, m.f.at)).verdict); const since = told.indexOf('seen_before');
  const did = ({ f: r }) => (r.outcome === 'passed_on_rerun' ? ['green', r.firstRerun === 'failed' ? 'Red again, then passed' : 'Passed on a rerun'] : r.outcome === 'failed_again' || r.firstRerun === 'failed' ? ['red', 'Red again'] : [null, 'No rerun recorded']);
  // Shown at first: how it began, the moment the answer changed, and the one that was opened. What lies between is folded.
  const turn = since > 4 ? since - 1 : 0; const shows = (i) => line[i] === x || (turn ? i < 2 || (i >= turn && i < since + 2) : i < Math.max(4, since + 2)); const rest = line.filter((_, i) => !shows(i)).length;
  const proofs = all.filter((r) => r.outcome === 'passed_on_rerun').map((r) => Date.parse(r.rerunAt ?? r.at)); const days = proofs.length ? Math.floor((Math.min(...proofs) - line[0].t) / 864e5) : 0;
  const box = h('ol', { class: 'line' }); const n = branches(line.map((m) => m.f));
  const fill = (every) => { let gap = 0; box.replaceChildren(...line.flatMap((m, i) => {
    if (!every && !shows(i)) { gap++; return []; }
    const [mark, then] = did(m); const li = h('li', { 'aria-current': m === x && 'true' }, h('a', { class: 'on', href: `#/f/${m.id}` }, day.format(m.t)), h('span', { class: 'branch' }, runOf(m.f, m.f.branch)), sign(told[i]), h('span', { class: 'did' }, mark && h('i', { class: mark }), then));
    const fold = gap ? [h('li', { class: 'fold' }, `${gap} more`)] : []; gap = 0; return [...fold, li]; }), ...(gap ? [h('li', { class: 'fold' }, `${gap} more`)] : [])); };
  fill(false);
  return h('section', { class: 'block' }, h('h3', {}, n > 1 ? `${n} branches hit it` : 'Only one branch hit it'),
    n > 1 && h('p', {}, told[0] === 'no_record' && 'The first one had nothing to go on.', since > 0 && (days > 1 ? ` For ${days} days nobody had proof. Then a rerun passed.` : ' Then a rerun passed.')),
    box, rest > 0 && h('button', { type: 'button', class: 'second all', onclick: (e) => { fill(true); e.target.remove(); box.querySelector('a')?.focus({ preventScroll: true }); } }, `Show all ${line.length}`),
    h('p', { class: 'quiet' }, 'From the project’s GitHub history. The answers are what Known Red gives for that moment, not something an agent was told at the time.'));
}

/* ---- all failures ---- */
/** Repeats without a cause, counted in Postgres when this copy was made. */
function nextList() {
  const list = (data.next?.rows ?? []).filter((r) => lamps.has(r.key)); if (!list.length) return null;
  const rows = h('ol', { class: 'next' }); const row = (r) => { const l = lamps.get(r.key); return h('li', {}, h('a', { href: `#/f/${l.list.at(-1).id}`, onpointerenter: () => room.point(l.key), onpointerleave: () => room.point(null), onfocus: () => room.point(l.key), onblur: () => room.point(null) },
    h('strong', {}, num.format(r.lately)), h('span', { class: 'name' }, l.name), h('span', { class: 'meta' }, `${l.repo.split('/')[1]}, ${plural(r.branches, 'branch', 'branches')} since ${day.format(new Date(r.first))}`))); };
  rows.append(...list.slice(0, 3).map(row));
  return h('section', { class: 'block tofix' }, h('h3', {}, 'Look into these first'), h('p', { class: 'quiet' }, 'They keep coming back, and no cause is saved. The number is how many branches they hit in the last two weeks of this history.'), rows,
    list.length > 3 && h('button', { type: 'button', class: 'second all', onclick: (e) => { rows.append(...list.slice(3).map(row)); e.target.remove(); rows.children[3].querySelector('a').focus({ preventScroll: true }); } }, `Show all ${list.length}`),
    h('details', {}, h('summary', {}, 'The SQL that made this list'), h('p', { class: 'quiet' }, `The ${num.format(data.next.of)} records come from Meko and are counted in Postgres, on ${data.next.engine}. Agents can ask for the same list.`), h('pre', {}, data.next.sql)));
}
function listPane() {
  const repos = [...new Set(items.map((x) => x.f.repo))].sort(); const count = h('p', { class: 'count', role: 'status' }); const rows = h('ul', { class: 'rows' });
  const change = (key) => (e) => { state[key] = e.target.value; state.rows = 100; fill(); history.replaceState(null, '', listLink()); };
  const pick = (label, key, options) => h('label', {}, label, h('select', { onchange: change(key) }, options.map(([v, t]) => h('option', { value: v, selected: state[key] === v }, t))));
  const order = [...lamps.values()].sort((a, b) => b.list.at(-1).t - a.list.at(-1).t);
  const first = nextList();
  const fill = () => {
    const q = state.q.trim().toLowerCase(); const now = room.now;
    const list = order.filter((l) => l.list[0].t <= now && (!state.repo || l.repo === state.repo) && (!state.answer || room.stateOf(l) === state.answer) && (!q || `${l.test}\n${l.error}\n${l.list.map((m) => m.f.branch).join('\n')}`.toLowerCase().includes(q)));
    if (first) first.hidden = Boolean(q || state.repo || state.answer || now < stop);
    room.dim(q || state.repo || state.answer ? new Set(list.map((l) => l.key)) : null);
    rows.replaceChildren(...list.slice(0, state.rows).map((l) => { const past = l.list.filter((m) => m.t <= now); const n = branches(past.map((m) => m.f)); return h('li', {}, h('a', { href: `#/f/${past.at(-1).id}`, onpointerenter: () => room.point(l.key), onpointerleave: () => room.point(null), onfocus: () => room.point(l.key), onblur: () => room.point(null) },
      pathOf(l.test) && h('span', { class: 'path' }, pathOf(l.test)), h('span', { class: 'name' }, l.name), h('span', { class: 'meta' }, sign(room.stateOf(l) ?? 'no_record'), h('span', {}, `${l.repo.split('/')[1]}, ${plural(n, 'branch', 'branches')}, ${day.format(past.at(-1).t)}`)))); }));
    if (list.length > state.rows) rows.append(h('li', { class: 'further' }, h('button', { type: 'button', class: 'second', onclick: () => { state.rows += 200; fill(); } }, `Show more of the ${num.format(list.length)}`)));
    count.textContent = !items.length ? 'This memory is empty. Fill it from a project’s recent history: node src/cli.js learn owner/repo' : !list.length ? 'Nothing fits. Clear the search or set a filter back to All.' : `${plural(list.length, 'different failure')} by ${day.format(now)}, newest first. The board shows the same ones.`;
  };
  changed = (_, done) => done && fill(); fill();
  return [h('div', { class: 'filters' }, h('h2', { tabindex: '-1' }, 'All failures'), h('label', { class: 'search' }, 'Search', h('input', { type: 'search', value: state.q, placeholder: 'Test, error or branch', autocomplete: 'off', spellcheck: 'false', oninput: change('q') })),
    pick('Repository', 'repo', [['', 'All'], ...repos.map((r) => [r, r])]), pick('Answer', 'answer', [['', 'All'], ...['seen_before', 'seen_unproven', 'main_broken'].map((v) => [v, SHORT[v]])])), first, count, rows].filter(Boolean);
}
/** The filters live in the address, so Back and a shared link show the same list. */
const listLink = () => { const p = new URLSearchParams(['q', 'repo', 'answer'].filter((k) => state[k]).map((k) => [k, state[k]])); return `#/failures${p.size ? `?${p}` : ''}`; };

/* ---- check a failure ---- */
const MOST = 25; // the same limit as the command line: more than this in one run is a broken build
/** @param told what report() needs: the agent's text is made from the same answers that are shown here */
function results(list, told, sample) {
  const w = worst(list.map((x) => x.d)); const partial = told.unread.length || told.notChecked;
  return h('div', { class: 'results', tabindex: '-1', role: 'region', 'aria-label': 'Answer' },
    partial ? h('p', { class: 'problem' }, 'Not every failure could be checked. Treat this run as yours.') : list.length > 1 && h('p', { class: 'lead' }, `${list.length} tests failed. For the whole run: ${w.advice}`),
    list.map(({ f, d }, i) => { const lamp = lamps.get(keyFor(f)); const part = field(d, f.test, lamp && h('p', {}, h('a', { href: `#/f/${lamp.list.at(-1).id}` }, 'Everything about this failure'))); if (i) part.classList.remove('takes'); return part; }),
    sample && h('p', { class: 'quiet' }, 'This log is from a real run of Meko’s own project. Meko is also where Known Red keeps its memory.'),
    h('section', { class: 'block' }, h('h3', {}, 'What an agent reads'), h('pre', {}, report(told))));
}

const SAMPLE = { repo: 'yugabyte/meko', branch: 'my-branch', log: '--- FAIL: TestFirstStartMovesAgentsBackOnce (2.12s)\n    agent_test.go:376: the second start moved Kiro CLI again: {"mcpServers": {"meko": {\nFAIL' };
function tryPane() {
  const out = h('div'); const trouble = h('div', { role: 'alert' });
  const problem = (t) => { out.replaceChildren(); trouble.replaceChildren(h('p', { class: 'problem' }, t)); trouble.scrollIntoView({ block: 'nearest' }); };
  const show = (el, key) => { trouble.replaceChildren(); out.replaceChildren(el); el.focus({ preventScroll: true }); el.scrollIntoView({ block: 'start' }); room.ask(lamps.has(key) ? key : null, { t: stop }); };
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
      return { f, d, c: d.verdict === 'no_record' ? undefined : causeOf(f) }; // the cause is for the agent's text
    });
    const notChecked = found.length - list.length;
    const told = { results: list.map(({ f, d, c }) => ({ failure: f, ...d, cause: c })), unread: [], notChecked, red: ['pasted log'], answer: notChecked ? null : worst(list.map((x) => x.d)) };
    show(results(list, told, sample), keyFor(list[0].f));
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
      show(results(r.results.map((x) => ({ f: x.failure, d: x })), r), keyFor(r.results[0].failure));
      load(0, true);
    } catch { problem('The local server did not answer. Is "npm start" still running?'); } finally { go.disabled = false; go.textContent = 'Check this run'; }
  };
  const own = h('button', {}, 'Check this log');
  const real = repos.includes(SAMPLE.repo) && h('button', { type: 'button', onclick: () => { repo.value = SAMPLE.repo; branch.value = SAMPLE.branch; log.value = SAMPLE.log; lead(); checkLog(null, true); } }, 'Try a real failure');
  // One main button at a time: the example while the box is empty, your own log once there is one.
  const lead = () => { const empty = !log.value.trim() && real; own.classList.toggle('second', Boolean(empty)); if (real) real.classList.toggle('second', !empty); };
  lead();
  return [h('div', { class: 'page' }, h('h2', { tabindex: '-1' }, 'Is this red yours?'),
    data.live
      ? [h('p', {}, 'Give a failed GitHub Actions run. The answer and its reasoning are saved in Meko for the next agent.'), h('form', { class: 'form', onsubmit: checkLink }, h('div', { class: 'part' }, h('label', {}, 'Link to the failed run', link)), go), h('h3', {}, 'Or paste a log')]
      : h('p', {}, 'Paste a failed log. It is checked in your browser against the saved history and is not sent anywhere.'),
    h('form', { class: 'form', onsubmit: checkLog }, h('div', { class: 'pairs' }, h('div', { class: 'part' }, h('label', {}, 'Repository', repo)), h('div', { class: 'part' }, h('label', {}, 'Your branch', branch))),
      h('div', { class: 'part' }, h('label', {}, 'Failed log (Go, Ginkgo, Vitest, Jest, Node, pytest or unittest)', log)),
      h('div', { class: 'actions' }, real, own))), trouble, out];
}

/* ---- what lies on the desk ---- */
const TITLES = { shift: 'Known Red', failures: 'All failures, Known Red', failure: 'One failure, Known Red', try: 'Check a log, Known Red', proof: 'Does it work? Known Red', inside: 'Inside Meko, Known Red' };
let shown;
function route() {
  const [path, query] = location.hash.split('?'); const [, page = '', id] = path.split('/');
  const name = { try: 'try', proof: 'proof', meko: 'inside', failures: 'failures', f: 'failure' }[page] ?? (data.shift.length ? 'shift' : 'failures');
  if (page === 'failures') { const p = new URLSearchParams(query); for (const k of ['q', 'repo', 'answer']) state[k] = p.get(k) ?? ''; }
  for (const a of document.querySelectorAll('[data-page]')) { if (a.dataset.page === name || (a.dataset.page === 'failures' && name === 'failure')) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  const here = document.querySelector('[data-page][aria-current]'); if (here) here.parentElement.scrollLeft = here.offsetLeft - 60; // on a phone the menu is wider than the screen
  document.title = TITLES[name]; tip.hidden = true; const inside = desk.contains(document.activeElement); const opening = !shown; const moved = shown !== name || name === 'failure';
  changed = () => {}; room.dim(null); room.point(null); const keep = stay; stay = false; const x = id && byId.get(id);
  document.body.dataset.pane = desk.dataset.pane = name;
  room.halt(); let wait = 0; stage.inert = (name === 'proof' || name === 'inside') && !phone.matches;
  if (name === 'shift') {
    desk.replaceChildren(...shiftPane()); const c = shift.cases[shift.i];
    if (!c) room.ask(null); else { const how = shift.calls[shift.i] ? 'answer' : 'call'; const d = how === 'answer' && said(c); const answer = d && { verdict: d.verdict, earlier: d.earlier.map((r) => ({ branch: r.branch, t: Date.parse(r.at) })) }; if (opening && !still()) room.run(start, c.x.t, 2600, (p) => 1 - (1 - p) ** 2, () => room.ask(c.key, { how, answer })); else wait = room.ask(c.key, { how, t: c.x.t, answer }); if (how === 'call') wait = 0; }
  } else if (name === 'failure') {
    if (x && !keep) room.go(x.t + 1000); desk.replaceChildren(...failurePane(x).filter(Boolean)); wait = room.ask(x?.key ?? null);
  } else {
    room.ask(null, { t: stop }); desk.replaceChildren(...{ failures: listPane, try: tryPane, proof: () => [h('a', { class: 'back shut', href: '#/' }, 'Back to the board'), proof(data)], inside: () => [h('a', { class: 'back shut', href: '#/' }, 'Back to the board'), insideMeko(data)] }[name]());
  }
  const takes = desk.querySelector('.takes'); if (wait && takes && !phone.matches) { takes.classList.add('arrive'); takes.style.animationDelay = `${wait}ms`; } // the answer opens when the line on the board has reached it
  if (moved) { desk.scrollTop = 0; if (phone.matches && !opening) scrollTo(0, name === 'shift' ? 0 : desk.getBoundingClientRect().top + scrollY - 8); }
  if (inside && moved && !desk.contains(document.activeElement)) (desk.querySelector('h2') ?? desk).focus({ preventScroll: true });
  shown = name; room.redraw();
}
const FORM = 4; // the form of data.json that this page can read, the same number as in src/server.js
/** Tries again when the connection drops, and in the minute after an update, when the old data can still come with the new page. */
async function load(tries = 0, again = false) {
  let found;
  try { const res = await fetch('data.json', tries ? { cache: 'reload' } : {}); if (res.ok) found = await res.json(); } catch { /* below */ }
  if (found?.form !== FORM) { if (tries === 6) throw new Error(); await new Promise((r) => setTimeout(r, 500 * 2 ** tries)); return load(tries + 1, again); }
  data = found; prepare(); build(); room.go(stop);
  document.getElementById('source').textContent = `${data.live ? 'Live from' : 'Copy of'} ${data.engine}, ${day.format(new Date(data.taken))}`;
  const missed = data.december && marksMissed(data.december); document.getElementById('missed').textContent = missed ? `${missed} of 4 marks missed` : '';
}
const showTip = (e) => {
  const el = e.target.closest?.('[data-tip]'); if (!el) { tip.hidden = true; return; }
  tip.textContent = el.dataset.tip; tip.hidden = false; const r = el.getBoundingClientRect(); const t = tip.getBoundingClientRect();
  tip.style.left = `${Math.max(8, Math.min(innerWidth - t.width - 8, r.left + r.width / 2 - t.width / 2))}px`; tip.style.top = `${r.top - t.height - 6 > 4 ? r.top - t.height - 6 : r.bottom + 6}px`;
};
for (const type of ['pointerover', 'focusin']) document.addEventListener(type, showTip);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') tip.hidden = true; });
desk.addEventListener('scroll', () => { tip.hidden = true; room?.redraw(); });
addEventListener('hashchange', () => room && route());
stage.parentElement.addEventListener('click', (e) => { if (e.target === e.currentTarget && stage.inert) location.hash = '#/'; }); // the covered board
document.querySelector('.skip').addEventListener('click', (e) => { e.preventDefault(); desk.focus(); }); // keeps the page's own address
load().then(route, (e) => { console.error(e); desk.replaceChildren(h('p', { class: 'loading' }, 'The failure history could not be read. Check your connection and load the page again. If you run this yourself, the terminal shows the reason.')); });

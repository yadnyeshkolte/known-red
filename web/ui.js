// Small pieces that every part of the page uses.
/** Builds an element. Text always goes in as text, never as HTML: test names and logs come from strangers. */
export const h = (tag, props = {}, ...kids) => {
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
/** The answers have the shapes of the lamps on the board, so nobody needs a colour to tell them apart. */
const SHAPES = {
  seen_before: [['circle', { cx: 10, cy: 10, r: 6.6, fill: 'none', 'stroke-width': 5 }]],
  main_broken: [['path', { d: 'M10 2.4 18.6 17.4H1.4z', 'stroke-width': 1.6, 'stroke-linejoin': 'round' }]],
  seen_unproven: [['circle', { cx: 10, cy: 10, r: 8.6, stroke: 'none' }]],
  failed_again: [['path', { d: 'M4 4 16 16M16 4 4 16', fill: 'none', 'stroke-width': 4.2, 'stroke-linecap': 'square' }]],
  no_record: [['circle', { cx: 10, cy: 10, r: 7.6, fill: 'none', 'stroke-width': 2.4, 'stroke-dasharray': '4.4 3.56' }]],
};
export const shape = (verdict) => {
  const make = (tag, attrs) => { const el = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
  const el = make('svg', { viewBox: '0 0 20 20', class: 'shape', 'aria-hidden': 'true', fill: 'currentColor', stroke: 'currentColor' });
  el.append(...SHAPES[verdict].map(([tag, attrs]) => make(tag, attrs)));
  return el;
};
export const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const full = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
export const num = new Intl.NumberFormat('en-GB');
export const plural = (n, one, many = `${one}s`) => `${num.format(n)} ${n === 1 ? one : many}`;
export const percent = (a, b) => `${Math.round((a / b) * 100)}%`;
export const runLink = (f) => (/^[\w.-]+\/[\w.-]+$/.test(f.repo) && /^[1-9]\d*$/.test(f.run) ? `https://github.com/${f.repo}/actions/runs/${f.run}` : null);
const GONE = 'yugabyte/meko'; // public when we read it. Since 31 December 2026 GitHub answers "not found"
export const safeLink = (u) => (/^https:\/\/github\.com\//.test(u ?? '') && !u.startsWith(`https://github.com/${GONE}/`) ? u : null);
export const rerunOf = (r) => ({ passed_on_rerun: r.firstRerun === 'failed' ? 'Red again, then a later rerun passed' : 'A rerun of the same commit passed', failed_again: 'A rerun failed again' }[r.outcome] ?? (r.firstRerun === 'failed' ? 'The rerun was red again' : 'No rerun recorded'));
export const SHORT = { seen_before: 'Seen before', main_broken: 'Main is broken', seen_unproven: 'Not proven flaky', failed_again: 'Red again', no_record: 'No earlier record' };
export const sign = (verdict, before) => h('span', { class: 'sign', 'data-verdict': verdict }, shape(verdict), h('span', { class: 'word' }, before, SHORT[verdict]));
export const runOf = (f, text) => f.repo === GONE ? h('span', { title: 'GitHub no longer shows this repo' }, text) : h('a', { href: runLink(f), target: '_blank', rel: 'noreferrer' }, text);
export const branches = (rows) => new Set(rows.map((r) => r.branch)).size;

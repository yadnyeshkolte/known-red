// The first screen: the whole memory drawn over time. Drag the line, and one failure is asked again on that day, by the same rules an agent uses.
import { asOf, decide, keyOf } from './lib/match.js';

const DAY = 864e5;
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const num = new Intl.NumberFormat('en-GB');

/** One mark for each failure and commit, in rows: a failure that came back has a row of its own, one that came once shares a row with others. */
export function layout(items, repos) {
  return repos.map((repo) => {
    const rows = [...Map.groupBy(items.filter((x) => x.f.repo === repo), (x) => x.key).entries()]
      .map(([key, list]) => ({ key, list: list.sort((a, b) => a.t - b.t) })).sort((a, b) => a.list[0].t - b.list[0].t);
    return { repo, back: rows.filter((r) => r.list.length > 1), once: rows.filter((r) => r.list.length === 1).map((r) => r.list[0]) };
  });
}

export function wall({ h, shape, items, byKey, first, end, words }) {
  const marks = items.map((x) => ({ ...x, key: keyOf(x.f), t: Date.parse(x.f.at), greenAt: Math.min(...x.records.filter((r) => r.outcome === 'passed_on_rerun').map((r) => Date.parse(r.rerunAt ?? r.at))) }));
  const green = (m, t = Infinity) => m.greenAt <= t && m.greenAt < Infinity;
  const repos = [...Map.groupBy(marks, (m) => m.f.repo)].sort((a, b) => b[1].length - a[1].length).map(([r]) => r);
  const bands = layout(marks, repos);
  const start = Math.floor(Math.min(...marks.map((m) => m.t)) / DAY) * DAY; const stop = Math.max(Date.parse(end), ...marks.map((m) => m.t));
  const inTime = [...marks].sort((a, b) => a.t - b.t);
  // Failures worth asking about: they came back, and the answer got better. The most proven ones first, one from each project before a second.
  const good = bands.map((b) => b.back.map((r) => ({ r, proofs: r.list.filter((m) => green(m)).length })).filter((x) => x.proofs > 0 && x.r.list.length > 2).sort((a, b) => b.proofs - a.proofs || b.r.list.length - a.r.list.length).map((x) => x.r));
  const tour = Array.from({ length: 5 }, (_, i) => good.map((g) => g[i])).flat().filter(Boolean);

  let asked = marks.find((m) => m.f === first.f); let now = Date.parse(first.f.at); let W = 0; let H = 0; let spots = []; let tops = []; let raf = 0; let size = 7;
  const canvas = h('canvas', { 'aria-hidden': 'true' }); const g = canvas.getContext('2d');
  const label = h('p', { class: 'wall-name' }); const date = h('span', { class: 'wall-date' }); const memory = h('p', { class: 'wall-memory' });
  const line = h('div', { class: 'wall-now', role: 'slider', tabindex: '0', 'aria-label': 'Day on which the memory is asked', 'aria-valuemin': 0, 'aria-valuemax': Math.round((stop - start) / DAY) }, date);
  const tip = h('p', { class: 'wall-tip', hidden: true });
  const names = h('div', { class: 'wall-repos', 'aria-hidden': 'true' });
  const box = h('div', { class: 'wall-box' }, canvas, names, line, label, tip);
  const field = h('section', { class: 'field-of-answer', 'aria-live': 'off', id: 'detail', tabindex: '-1', 'aria-label': 'The answer on that day' });
  const css = getComputedStyle(document.documentElement); const paint = {}; const colour = (name) => paint[name] ??= css.getPropertyValue(name).trim();

  const pad = 10; const X = (t) => pad + ((t - start) / (stop - start)) * (W - pad * 2); const T = (x) => Math.max(start, Math.min(stop, start + ((x - pad) / (W - pad * 2)) * (stop - start)));
  function place() {
    W = box.clientWidth; H = box.clientHeight; const ratio = devicePixelRatio || 1;
    canvas.width = W * ratio; canvas.height = H * ratio; g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const foot = 22; const head = 19; const gap = 8; const room = H - foot - bands.length * (head + gap);
    // Every project gets room for its rows. When there are too many, the ones that came back most often keep a row and the rest move to the shared ones.
    const fits = Math.max(bands.length, Math.floor(room / 5.5) - bands.length * 3); const want = bands.map(() => 0);
    for (let left = fits, open = true; left > 0 && open;) { open = false; bands.forEach((b, i) => { if (left > 0 && want[i] < b.back.length) { want[i]++; left--; open = true; } }); }
    const total = want.reduce((a, b) => a + b + 3, 0); const step = Math.min(14, room / total); size = Math.max(5, Math.min(9, step * .86)); const spare = (room - step * total) / bands.length; let y = 0; spots = []; tops = [];
    bands.forEach((b, i) => {
      const own = [...b.back].sort((a, c) => c.list.length - a.list.length).slice(0, want[i]).sort((a, c) => a.list[0].t - c.list[0].t); const rest = b.back.filter((r) => !own.includes(r)).flatMap((r) => r.list);
      tops.push(y); y += head;
      own.forEach((r) => { y += step; for (const m of r.list) spots.push({ m, x: X(m.t), y: y - step / 2, row: r }); });
      [...b.once, ...rest].sort((a, c) => a.t - c.t).forEach((m, n) => spots.push({ m, x: X(m.t), y: y + step * ((n % 3) + .5) })); y += step * 3 + gap + spare;
    });
    names.replaceChildren(...bands.map((b, i) => h('span', { style: { top: `${tops[i]}px` } }, b.repo)));
    draw();
  }
  const square = (x, y, s) => g.fillRect(x - s / 2, y - s / 2, s, s);
  const ring = (x, y, s) => { g.lineWidth = Math.max(1.6, s * .3); g.beginPath(); g.arc(x, y, s / 2 - g.lineWidth / 2 + .4, 0, 7); g.stroke(); };
  function draw() {
    raf = 0; const ink = colour('--ink'); const red = colour('--failed'); const passed = colour('--passed'); const key = asked.key;
    g.clearRect(0, 0, W, H); g.fillStyle = colour('--surface'); g.fillRect(0, 0, X(now), H); // what has not happened yet stays empty
    g.font = '500 13px Archivo, sans-serif'; g.textAlign = 'center'; const every = W < 620 ? 14 : 7;
    for (let t = start; t <= stop; t += every * DAY) { g.fillStyle = colour('--line'); g.fillRect(Math.round(X(t)), 0, 1, H - 20); g.fillStyle = colour('--slate'); g.textAlign = t === start ? 'left' : 'center'; g.fillText(day.format(t), t === start ? 2 : X(t), H - 5); }
    const mine = spots.filter((s) => s.m.key === key && s.m.t <= now);
    const threads = Map.groupBy(spots.filter((s) => s.row && s.m.t <= now), (s) => s.row);
    g.lineCap = 'butt'; for (const [row, list] of threads) { const on = row.key === key; g.strokeStyle = on ? ink : '#b7c0d0'; g.lineWidth = on ? 2 : 1; g.beginPath(); g.moveTo(list[0].x, list[0].y); g.lineTo(on ? X(now) : list.at(-1).x, list[0].y); g.stroke(); }
    g.globalAlpha = .62; for (const s of spots) if (s.m.t <= now && s.m.key !== key) { if (green(s.m, now)) { g.strokeStyle = passed; ring(s.x, s.y, size); } else { g.fillStyle = red; square(s.x, s.y, size - 1); } }
    g.globalAlpha = 1; const big = Math.max(12, size + 5);
    for (const s of mine) { g.fillStyle = colour('--surface'); square(s.x, s.y, big + 5); if (green(s.m, now)) { g.strokeStyle = passed; ring(s.x, s.y, big + 1); } else { g.fillStyle = red; square(s.x, s.y, big - 2); } }
    const at = spots.find((s) => s.m.key === key); const px = X(now);
    line.style.transform = `translateX(${px}px)`; date.style.transform = `translateX(${Math.max(-px, Math.min(W - px - date.offsetWidth, -date.offsetWidth / 2))}px)`;
    if (at) { label.textContent = asked.f.test.split(' > ').at(-1); const w = label.offsetWidth; label.style.transform = `translate(${Math.max(0, Math.min(W - w, px - w - 14 < 0 ? px + 14 : px - w - 14))}px, ${Math.max(0, at.y - 34)}px)`; }
  }
  const redraw = () => { raf ||= requestAnimationFrame(draw); };

  let shown = '';
  function answer() {
    const f = { ...asked.f, branch: '\0your branch', sha: '\0now', at: new Date(now + 1).toISOString(), attempt: 1 };
    const d = decide(f, asOf(byKey.get(asked.key) ?? [], new Date(now).toISOString())); const text = day.format(now); date.textContent = text;
    const known = inTime.filter((m) => m.t <= now); const proven = known.filter((m) => green(m, now)).length;
    memory.textContent = known.length ? `Replayed from GitHub history. By ${text}: ${num.format(known.length)} failures, and ${num.format(proven)} of them passed on a rerun.` : `Replayed from GitHub history. On ${text} there was nothing to remember yet.`;
    line.setAttribute('aria-valuenow', Math.round((now - start) / DAY)); line.setAttribute('aria-valuetext', `${text}. ${d.title}. ${d.reason}`);
    const sign = `${asked.key} ${d.verdict} ${d.reason} ${text}`;
    if (sign !== shown) {
      shown = sign; field.dataset.verdict = d.verdict;
      field.replaceChildren(h('div', { class: 'wide' },
        h('p', { class: 'asked' }, 'If ', h('a', { href: `#/f/${asked.id}` }, asked.f.test), ` failed on your branch on ${text}, the answer is`),
        h('h2', {}, shape(d.verdict), h('span', {}, words[d.verdict])),
        h('div', { class: 'because' }, h('p', { class: 'do' }, d.advice), h('p', {}, d.reason))));
    }
    redraw();
  }
  const go = (t) => { now = Math.max(start, Math.min(stop, t)); answer(); };
  const pick = (m, t = m.t) => { asked = m; go(t); };

  /* pointer: press on a mark to ask about that failure, or drag anywhere to move the day */
  let held = false; let playing = 0;
  const halt = () => { cancelAnimationFrame(playing); playing = 0; play.textContent = 'Play the two months'; };
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const near = (x, y, reach) => spots.filter((s) => s.m.t <= now).map((s) => [Math.hypot(s.x - x, s.y - y), s]).filter(([d]) => d < reach).sort((a, b) => a[0] - b[0])[0]?.[1];
  box.addEventListener('pointerdown', (e) => {
    if (e.button) return; halt(); tip.hidden = true; const [x, y] = at(e); const onLine = Math.abs(x - X(now)) < 14; const s = !onLine && near(x, y, e.pointerType === 'touch' ? 18 : 10);
    if (s) { asked = s.m; answer(); } else { held = true; box.setPointerCapture(e.pointerId); go(T(x)); }
    line.focus({ preventScroll: true });
  });
  box.addEventListener('mousedown', (e) => e.preventDefault()); // keeps the focus on the line, so the arrow keys go on from here
  box.addEventListener('pointermove', (e) => {
    const [x, y] = at(e); if (held) return go(T(x));
    const s = e.pointerType === 'mouse' && near(x, y, 9); box.style.cursor = s ? 'pointer' : 'ew-resize'; tip.hidden = !s; if (!s) return;
    tip.replaceChildren(h('b', {}, s.m.f.test), h('span', {}, `${s.m.f.branch}, ${day.format(s.m.t)}. ${green(s.m, now) ? 'Passed on a rerun.' : 'Failed.'}`));
    tip.style.transform = `translate(${Math.max(4, Math.min(W - tip.offsetWidth - 4, s.x + 14))}px, ${s.y + 14 + tip.offsetHeight > H ? s.y - 14 - tip.offsetHeight : s.y + 14}px)`;
  });
  box.addEventListener('pointerleave', () => { tip.hidden = true; });
  for (const type of ['pointerup', 'pointercancel']) box.addEventListener(type, () => { held = false; });
  line.addEventListener('keydown', (e) => {
    const step = { ArrowRight: DAY, ArrowUp: DAY, ArrowLeft: -DAY, ArrowDown: -DAY, PageUp: 7 * DAY, PageDown: -7 * DAY }[e.key]; const to = step ? now + step : { Home: start, End: stop }[e.key];
    if (to === undefined) return; e.preventDefault(); halt(); go(to);
  });

  /* the one animation: two months, about 14 seconds, only when asked for */
  const calm = matchMedia('(prefers-reduced-motion: reduce)'); // then it moves one week at a time
  function run() {
    if (playing) return halt();
    play.textContent = 'Stop'; const from = start; const began = performance.now(); const long = 14_000 * ((stop - from) / (stop - start));
    const tick = (ms) => { const p = Math.min(1, (ms - began) / long); const to = from + (stop - from) * p;
      const t = calm.matches && p < 1 ? start + Math.floor((to - start) / (7 * DAY)) * 7 * DAY : to; if (t !== now) go(Math.max(from, t)); if (p < 1 && box.isConnected) playing = requestAnimationFrame(tick); else halt(); };
    playing = requestAnimationFrame(tick);
  }
  const play = h('button', { type: 'button', class: 'link', onclick: run }, 'Play the two months');
  let turn = 0; const other = h('button', { type: 'button', class: 'link', onclick: () => { halt(); const r = tour[turn++ % tour.length]; if (r.key === asked.key && tour.length > 1) return other.click(); pick(r.list.at(-1)); } }, 'Ask about another failure');
  new ResizeObserver(() => { if (box.clientWidth !== W || box.clientHeight !== H) place(); }).observe(box);
  document.fonts?.ready.then(redraw); answer();
  return h('div', { class: 'wall' }, h('div', { class: 'wide wall-bar' }, memory, h('div', { class: 'wall-buttons' }, play, tour.length > 1 && other)), box,
    h('p', { class: 'wide wall-key' }, h('span', {}, h('i', { class: 'red' }), 'Failed'), h('span', {}, h('i', { class: 'green' }), 'Failed, then the same commit passed on a rerun'), h('span', {}, h('i', { class: 'thread' }), 'The same test, the same error')), field);
}

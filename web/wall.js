// The first screen. Above: the whole memory drawn over time. Under it, a ribbon: one failure, coloured by the answer it would have got on each day.
// Drag the line, and that failure is asked again on that day, by the same rules an agent uses.
import { asOf, decide, keyOf } from './lib/match.js';

const DAY = 864e5;
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const num = new Intl.NumberFormat('en-GB');
const HEAD = 24; const BAR = 52; const RIBBON = 58; // heights: the dates, the name of the failure, the ribbon

/** One mark for each failure and commit, in rows: a failure that came back has a row of its own, one that came once shares a row with others. */
export function layout(items, repos) {
  return repos.map((repo) => {
    const rows = [...Map.groupBy(items.filter((x) => x.f.repo === repo), (x) => x.key).entries()]
      .map(([key, list]) => ({ key, list: list.sort((a, b) => a.t - b.t) })).sort((a, b) => a.list[0].t - b.list[0].t);
    return { repo, back: rows.filter((r) => r.list.length > 1), once: rows.filter((r) => r.list.length === 1).map((r) => r.list[0]) };
  });
}

export function wall({ h, shape, items, byKey, first, end, words }) {
  const marks = items.map((x) => ({ ...x, key: x.f.key ?? keyOf(x.f), t: Date.parse(x.f.at), greenAt: Math.min(...x.records.filter((r) => r.outcome === 'passed_on_rerun').map((r) => Date.parse(r.rerunAt ?? r.at))) }));
  const green = (m, t = Infinity) => m.greenAt <= t && m.greenAt < Infinity;
  const repos = [...Map.groupBy(marks, (m) => m.f.repo)].sort((a, b) => b[1].length - a[1].length).map(([r]) => r);
  const bands = layout(marks, repos);
  const start = Math.floor(Math.min(...marks.map((m) => m.t)) / DAY) * DAY; const stop = Math.max(Date.parse(end), ...marks.map((m) => m.t));
  const inTime = [...marks].sort((a, b) => a.t - b.t);
  // Failures worth asking about: they came back, and the answer got better. The most proven ones first, one from each project before a second.
  const good = bands.map((b) => b.back.map((r) => ({ r, proofs: r.list.filter((m) => green(m)).length })).filter((x) => x.proofs > 0 && x.r.list.length > 2).sort((a, b) => b.proofs - a.proofs || b.r.list.length - a.r.list.length).map((x) => x.r));
  const tour = Array.from({ length: 5 }, (_, i) => good.map((g) => g[i])).flat().filter(Boolean);

  let asked = marks.find((m) => m.f === first.f); let now = Date.parse(first.f.at); let W = 0; let H = 0; let spots = []; let beads = []; let tops = []; let raf = 0; let size = 7; let laid = '';
  const canvas = h('canvas', { 'aria-hidden': 'true' }); const g = canvas.getContext('2d');
  const date = h('span', { class: 'wall-date' }); const memory = h('p', { class: 'wall-memory' });
  const line = h('div', { class: 'wall-now', role: 'slider', tabindex: '0', 'aria-label': 'Day on which the memory is asked', 'aria-valuemin': 0, 'aria-valuemax': Math.round((stop - start) / DAY) }, date);
  const tip = h('p', { class: 'wall-tip', hidden: true });
  const names = h('div', { class: 'wall-repos', 'aria-hidden': 'true' });
  const nameOf = (m) => m.f.test.split(' > ').at(-1);
  const short = (m) => { const name = nameOf(m); return name.length > 80 ? `${name.slice(0, 78)}…` : name; };
  const choose = h('select', { onchange: () => { halt(); pick(marks.filter((m) => m.key === choose.value).sort((a, b) => b.t - a.t)[0]); } }); const life = h('p', { class: 'wall-life' });
  const bar = h('div', { class: 'wall-asked' }, h('label', {}, h('span', {}, 'One failure'), choose), life);
  const box = h('div', { class: 'wall-box' }, canvas, names, line, bar, tip);
  const field = h('section', { class: 'field-of-answer', 'aria-live': 'off', id: 'detail', tabindex: '-1', 'aria-label': 'The answer on that day' });
  const css = getComputedStyle(document.documentElement); const paint = {}; const colour = (name) => paint[name] ??= css.getPropertyValue(name).trim();

  /** What a branch that nobody has seen before would be told about this failure at one moment. */
  const ask = (m, t) => decide({ ...m.f, branch: '\0your branch', sha: '\0now', at: new Date(t + 1).toISOString(), attempt: 1 }, asOf(byKey.get(m.key) ?? [], new Date(t).toISOString()));
  /** The answer over time, as stretches. Asked once a day, then the moment of each change is searched for. */
  const lives = new Map();
  function lifeOf(m) {
    if (lives.has(m.key)) return lives.get(m.key);
    const out = [{ from: start, verdict: 'no_record' }]; const begin = Math.min(...marks.filter((x) => x.key === m.key).map((x) => x.t));
    for (let t = Math.floor(begin / DAY) * DAY; t <= stop; t += DAY) {
      const to = Math.min(stop, t + DAY); const verdict = ask(m, to).verdict; const last = out.at(-1).verdict;
      if (verdict === last) continue;
      let a = t; let b = to; while (b - a > 6e4) { const mid = (a + b) / 2; if (ask(m, mid).verdict === last) a = mid; else b = mid; }
      out.push({ from: b, verdict: ask(m, b).verdict }); if (out.at(-1).verdict !== verdict) out.push({ from: to, verdict });
    }
    lives.set(m.key, out); return out;
  }

  const pad = 10; const X = (t) => pad + ((t - start) / (stop - start)) * (W - pad * 2); const T = (x) => Math.max(start, Math.min(stop, start + ((x - pad) / (W - pad * 2)) * (stop - start)));
  function place() {
    W = box.clientWidth; H = box.clientHeight; const ratio = devicePixelRatio || 1;
    canvas.width = W * ratio; canvas.height = H * ratio; g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const lane = 15; const head = 18; const gap = 7; const room = H - HEAD - BAR - RIBBON - 6 - bands.length * (head + lane + gap);
    // Every project gets room for its rows. When there are too many, the ones that came back most often keep a row. Everything else is a thin line in the last lane.
    const fits = Math.max(bands.length, Math.floor(room / 6.4)); const want = bands.map(() => 0);
    for (let left = fits, open = true; left > 0 && open;) { open = false; bands.forEach((b, i) => { if (left > 0 && want[i] < b.back.length) { want[i]++; left--; open = true; } }); }
    const total = want.reduce((a, b) => a + b, 0); const step = Math.min(14, room / Math.max(1, total)); size = Math.max(5, Math.min(9, step * .84)); const spare = (room - step * total) / bands.length; let y = HEAD; spots = []; tops = [];
    bands.forEach((b, i) => {
      const own = [...b.back].sort((a, c) => (c.key === asked.key) - (a.key === asked.key) || c.list.length - a.list.length).slice(0, want[i]).sort((a, c) => a.list[0].t - c.list[0].t); const rest = b.back.filter((r) => !own.includes(r)).flatMap((r) => r.list);
      tops.push(y); y += head;
      own.forEach((r) => { y += step; for (const m of r.list) spots.push({ m, x: X(m.t), y: y - step / 2, row: r }); });
      for (const m of [...b.once, ...rest]) spots.push({ m, x: X(m.t), y: y + lane / 2 + 2 }); y += lane + gap + spare;
    });
    names.replaceChildren(...bands.map((b, i) => h('span', { style: { top: `${tops[i]}px` } }, b.repo)));
    laid = asked.key; draw();
  }
  const square = (x, y, s) => g.fillRect(x - s / 2, y - s / 2, s, s);
  const ring = (x, y, s) => { g.lineWidth = Math.max(1.6, s * .3); g.beginPath(); g.arc(x, y, s / 2 - g.lineWidth / 2 + .4, 0, 7); g.stroke(); };
  function draw() {
    raf = 0; const ink = colour('--ink'); const red = colour('--failed'); const passed = colour('--passed'); const white = colour('--surface'); const key = asked.key; const px = X(now); const floor = H - RIBBON - BAR;
    g.clearRect(0, 0, W, H); g.fillStyle = white; g.fillRect(0, HEAD, px, floor - HEAD); // what has not happened yet stays empty
    g.font = '500 13px Archivo, sans-serif'; const every = W < 620 ? 14 : 7;
    for (let t = start; t <= stop; t += every * DAY) { const x = X(t); g.fillStyle = colour('--line'); g.fillRect(Math.round(x), HEAD, 1, floor - HEAD); g.fillStyle = colour('--slate'); g.textAlign = t === start ? 'left' : 'center'; if (x < W - 20) g.fillText(day.format(t), t === start ? 10 : x, 16); }
    const threads = Map.groupBy(spots.filter((s) => s.row && s.m.t <= now), (s) => s.row);
    for (const [row, list] of threads) { const on = row.key === key; g.strokeStyle = on ? ink : '#c3cbd8'; g.lineWidth = on ? 2 : 1; g.beginPath(); g.moveTo(list[0].x, list[0].y); g.lineTo(on ? px : list.at(-1).x, list[0].y); g.stroke(); }
    for (const s of spots) {
      if (s.m.t > now || s.m.key === key) continue; const ok = green(s.m, now);
      if (!s.row) { g.globalAlpha = .4; g.fillStyle = ok ? passed : red; g.fillRect(s.x - .75, s.y - 6, 1.5, 12); continue; }
      g.globalAlpha = .6; if (ok) { g.strokeStyle = passed; ring(s.x, s.y, size); } else { g.fillStyle = red; square(s.x, s.y, size - 1); }
    }
    g.globalAlpha = 1; const mark = (s, big) => { g.fillStyle = white; if (green(s.m, now)) { g.beginPath(); g.arc(s.x, s.y, big / 2 + 2.5, 0, 7); g.fill(); g.strokeStyle = passed; ring(s.x, s.y, big + 1); } else { square(s.x, s.y, big + 3); g.fillStyle = red; square(s.x, s.y, big - 1); } };
    for (const s of spots) if (s.m.key === key && s.m.t <= now) mark(s, Math.max(9, size + 2));

    // the ribbon: the answer on every day so far
    const top = H - RIBBON; const parts = lifeOf(asked); g.textAlign = 'left'; g.font = '650 14px Archivo, sans-serif';
    parts.forEach((p, i) => {
      if (p.from > now) return; const x = i ? X(p.from) : 0; const to = Math.min(px, parts[i + 1] ? X(parts[i + 1].from) : W); const text = words[p.verdict];
      g.fillStyle = colour(`--field-${p.verdict}`); g.fillRect(x, top, to - x, RIBBON);
      if (g.measureText(text).width + 20 < to - x) { g.fillStyle = p.verdict === 'no_record' ? ink : white; g.fillText(text, x + 10, top + 19); }
    });
    beads = marks.filter((m) => m.key === key).sort((a, b) => a.t - b.t).map((m) => ({ m, x: X(m.t), y: top + 39 })); for (const s of beads) if (s.m.t <= now) mark(s, 13);
    line.style.transform = `translateX(${px}px)`; date.style.transform = `translateX(${Math.max(-px, Math.min(W - px - date.offsetWidth, -date.offsetWidth / 2))}px)`;
  }
  const redraw = () => { raf ||= requestAnimationFrame(draw); };

  let shown = '';
  function answer() {
    const d = ask(asked, now); const text = day.format(now); date.textContent = text;
    const known = inTime.filter((m) => m.t <= now); const proven = known.filter((m) => green(m, now)).length;
    memory.textContent = known.length ? `Replayed from GitHub history. By ${text}: ${num.format(known.length)} failures, ${num.format(proven)} of them passed on a rerun.` : `Replayed from GitHub history. On ${text} there is nothing to remember yet.`;
    const mine = marks.filter((m) => m.key === asked.key); const past = mine.filter((m) => m.t <= now); const on = new Set(past.map((m) => m.f.branch)).size;
    life.textContent = past.length ? `${asked.f.repo}: failed ${past.length === 1 ? 'once' : `${past.length} times`} on ${on} ${on === 1 ? 'branch' : 'branches'} so far` : `${asked.f.repo}: it has not failed yet`;
    if (choose.value !== asked.key) { if (![...choose.options].some((o) => o.value === asked.key)) choose.prepend(h('option', { value: asked.key }, short(asked))); choose.value = asked.key; }
    line.setAttribute('aria-valuenow', Math.round((now - start) / DAY)); line.setAttribute('aria-valuetext', `${text}. ${d.title}. ${d.reason}`);
    const sign = `${asked.key} ${d.verdict} ${d.reason} ${text}`;
    if (sign !== shown) {
      shown = sign; field.dataset.verdict = d.verdict;
      field.replaceChildren(h('div', { class: 'wide' },
        h('p', { class: 'asked' }, 'If ', h('a', { href: `#/f/${asked.id}` }, nameOf(asked)), ` failed on your branch on ${text}, the answer is`),
        h('h2', { class: words[d.verdict].length > 12 && 'long' }, shape(d.verdict), h('span', {}, words[d.verdict])),
        h('div', { class: 'because' }, h('p', { class: 'do' }, d.advice), h('p', {}, d.reason))));
    }
    if (W && laid !== asked.key) place(); else redraw(); // the failure that is asked about always has a row of its own
  }
  const go = (t) => { now = Math.max(start, Math.min(stop, t)); answer(); };
  const pick = (m, t = m.t) => { asked = m; go(t); };

  /* pointer: press on a mark to ask about that failure, or drag anywhere to move the day */
  let held = false; let playing = 0;
  const halt = () => { cancelAnimationFrame(playing); playing = 0; play.textContent = 'Play the two months'; play.classList.remove('second'); };
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const near = (x, y, reach) => [...beads, ...spots].filter((s) => s.m.t <= now).map((s) => [Math.hypot(s.x - x, s.y - y), s]).filter(([d]) => d < reach).sort((a, b) => a[0] - b[0])[0]?.[1];
  box.addEventListener('pointerdown', (e) => {
    if (e.button || bar.contains(e.target)) return; halt(); tip.hidden = true; const [x, y] = at(e); const onLine = Math.abs(x - X(now)) < 14; const s = !onLine && near(x, y, e.pointerType === 'touch' ? 18 : 10);
    if (s) { asked = s.m; if (beads.includes(s)) go(s.m.t); else answer(); } else { held = true; box.setPointerCapture(e.pointerId); go(T(x)); }
    line.focus({ preventScroll: true });
  });
  box.addEventListener('mousedown', (e) => { if (!bar.contains(e.target)) e.preventDefault(); }); // keeps the focus on the line, so the arrow keys go on from here
  box.addEventListener('pointermove', (e) => {
    const [x, y] = at(e); if (held) return go(T(x)); if (bar.contains(e.target)) { tip.hidden = true; return; }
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
    play.textContent = 'Stop'; play.classList.add('second'); const from = start; const began = performance.now(); const long = 14_000 * ((stop - from) / (stop - start));
    const tick = (ms) => { const p = Math.min(1, (ms - began) / long); const to = from + (stop - from) * p;
      const t = calm.matches && p < 1 ? start + Math.floor((to - start) / (7 * DAY)) * 7 * DAY : to; if (t !== now) go(Math.max(from, t)); if (p < 1 && box.isConnected) playing = requestAnimationFrame(tick); else halt(); };
    playing = requestAnimationFrame(tick);
  }
  const play = h('button', { type: 'button', onclick: run }, 'Play the two months');
  const usual = [marks.find((m) => m.f === first.f), ...tour.map((r) => r.list.at(-1))]; const listed = [...new Map(usual.toReversed().map((m) => [`${m.f.repo} ${nameOf(m)}`, m])).values()].reverse(); // one line for each name
  choose.append(...repos.map((repo) => [repo, listed.filter((m) => m.f.repo === repo)]).filter(([, l]) => l.length).map(([repo, l]) => h('optgroup', { label: repo }, l.map((m) => h('option', { value: m.key }, short(m))))));
  new ResizeObserver(() => { if (box.clientWidth !== W || box.clientHeight !== H) place(); }).observe(box);
  document.fonts?.ready.then(redraw); answer();
  const key = h('p', { class: 'wall-key' }, h('span', {}, h('i', { class: 'red' }), 'Failed'), h('span', {}, h('i', { class: 'green' }), 'Failed, then the same commit passed on a rerun'));
  return { play, wall: h('div', { class: 'wall' }, h('div', { class: 'wide wall-bar' }, memory, key), box, field) };
}

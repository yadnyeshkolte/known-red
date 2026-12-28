// The board: one lamp for each different failure, the days under it, and the route from the branches that hit a failure to its answer.
const DAY = 864e5;
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const STATES = ['seen_unproven', 'seen_before', 'main_broken'];
/** How many tiles wide a lamp is: more branches, a bigger lamp. */
export const sizeOf = (branches) => (branches > 15 ? 4 : branches > 5 ? 3 : branches > 1 ? 2 : 1);

/** Puts the lamps of one project on tiles, in the order in which they first failed: down a column, then the next one. Small lamps fill the gaps. */
export function pack(lamps, rows) {
  const taken = []; const from = {}; let cols = 0; const spots = [];
  const free = (c, r, s) => { for (let x = c; x < c + s; x++) for (let y = r; y < r + s; y++) if (taken[x]?.[y]) return false; return true; };
  for (const lamp of lamps) {
    const s = Math.min(lamp.size, rows); let c = from[s] ?? 0; let r = 0;
    search: for (; ; c++) for (r = 0; r + s <= rows; r++) if (free(c, r, s)) break search;
    from[s] = c; for (let x = c; x < c + s; x++) for (let y = r; y < r + s; y++) (taken[x] ??= [])[y] = true;
    cols = Math.max(cols, c + s); spots.push({ lamp, c, r, s });
  }
  return { cols, rows, spots };
}

/** Finds the largest tile with which every project fits into the space. The smallest projects share a band. */
export function arrange(groups, width, height, { head, gap, most = 24, least = 5 }) {
  let bands = [...groups].sort((a, b) => weight(b) - weight(a)).map((g) => [g]);
  while (bands.length > 3) { const last = bands.pop(); bands[bands.length - 1].push(...last); }
  const room = height - bands.length * (head + gap);
  for (let tile = most; ; tile -= 0.5) {
    const wide = Math.floor(width / tile); let rows = 0;
    const out = bands.map((band) => {
      for (let n = Math.max(1, Math.ceil(band.reduce((a, g) => a + weight(g), 0) / wide)); ; n++) {
        const parts = band.map((g) => ({ ...g, ...pack(g.lamps, Math.max(n, ...g.lamps.map((l) => l.size))) }));
        if (parts.reduce((a, p) => a + p.cols, 0) + (parts.length - 1) * 2 <= wide || n > 400) { const most = Math.max(...parts.map((p) => p.rows)); rows += most; return { parts, rows: most }; }
      }
    });
    if (rows * tile <= room || tile <= least) return { tile: width / wide > tile * 1.25 ? tile : width / wide, bands: out, spare: Math.max(0, room - rows * (width / wide)) };
  }
}
const weight = (g) => g.lamps.reduce((a, l) => a + l.size ** 2, 0);

/** A line that turns with cut corners, like the lines on a signal box diagram. */
function cut(points, by = 9) {
  const out = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const [p, q, r] = [points[i - 1], points[i], points[i + 1]]; const step = (a, b) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; const n = Math.min(by, d / 2); return [a[0] + ((b[0] - a[0]) / d) * n, a[1] + ((b[1] - a[1]) / d) * n]; };
    out.push(step(q, p), step(q, r));
  }
  return [...out, points.at(-1)];
}

/**
 * @param lamps [{key, repo, name, size, branches, list: failures in time order, steps: [[from, verdict]]}]
 * @param on {pick(lamp), day(now), target(): the height at which the desk takes the route in, or null}
 */
export function board({ h, lamps, start, stop, on }) {
  const canvas = h('canvas', { 'aria-hidden': 'true' }); const g = canvas.getContext('2d'); const plates = h('div', { class: 'plates', 'aria-hidden': 'true' });
  const date = h('span', { class: 'date' });
  const line = h('div', { class: 'now', role: 'slider', tabindex: '0', 'aria-label': 'Day shown on the board', 'aria-valuemin': 0, 'aria-valuemax': Math.round((stop - start) / DAY) }, date);
  const tip = h('p', { class: 'board-tip', hidden: true });
  const play = h('button', { type: 'button', class: 'second play', onclick: () => run() }, 'Play the two months');
  const box = h('div', { class: 'board' }, canvas, plates, line, tip, play);
  const css = getComputedStyle(document.documentElement); const paint = {}; const colour = (name) => paint[name] ??= css.getPropertyValue(name).trim();
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const groups = [...Map.groupBy(lamps, (l) => l.repo)].map(([repo, list]) => ({ repo, lamps: list.sort((a, b) => a.list[0].t - b.list[0].t || (a.key < b.key ? -1 : 1)) }));
  const byKey = new Map(lamps.map((l) => [l.key, l]));
  const days = Array.from({ length: Math.ceil((stop - start) / DAY) }, () => [0, 0]);
  for (const l of lamps) for (const m of l.list) { const d = days[Math.min(days.length - 1, Math.floor((m.t - start) / DAY))]; d[0]++; if (m.greenAt < Infinity) d[1]++; }
  const peak = Math.max(1, ...days.map((d) => d[0]));

  let now = stop; let asked = null; let mode = 'answer'; let match = null; let over = null; let W = 0; let H = 0; let spots = []; let bandsAt = []; let floor = 0; let tile = 0; let raf = 0; let drawn = 1; let x0 = 0; let foot = 0; let JOIN = 0; let given = null;
  const stateOf = (l, t = now) => { let v = null; for (const [from, verdict] of l.steps) { if (from > t) break; v = verdict; } return v; };
  const isToday = (l) => l.list.some((m) => m.t <= now && now - m.t < DAY);
  const RAIL = 120; const RIBBON = 38; const EDGE = 22; const GUT = 11; // lines come in through the gutter on the left and leave through the one on the right
  const X = (t) => x0 + ((t - start) / (stop - start)) * (W - x0 - EDGE); const T = (x) => Math.max(start, Math.min(stop, start + ((x - x0) / (W - x0 - EDGE)) * (stop - start)));

  const ribbon = () => H - foot - RAIL + 6;

  function place() {
    W = box.clientWidth; H = box.clientHeight; if (!W || !H) return; const ratio = Math.min(3, devicePixelRatio || 1);
    canvas.width = W * ratio; canvas.height = H * ratio; g.setTransform(ratio, 0, 0, ratio, 0, 0);
    const small = W < 620; x0 = small ? 22 : 200; foot = small ? 58 : 0; JOIN = small || H < 600 ? 50 : 66; floor = H - foot - RAIL - JOIN; const pad = small ? 21 : 26; const head = 22; const gap = 14;
    const made = arrange(groups, W - pad - EDGE, floor - 4, { head, gap }); tile = made.tile; spots = []; bandsAt = []; let y = 0; const names = [];
    const share = made.spare / Math.max(1, made.bands.length);
    for (const band of made.bands) {
      let c0 = 0; bandsAt.push(y + gap / 2 + 1); const top = y + gap + head;
      for (const p of band.parts) {
        const x = pad + c0 * tile; const room = Math.min(p.cols * tile + tile * 2, W - x - 20);
        names.push(h('span', { style: { left: `${x}px`, top: `${y + gap}px`, maxWidth: `${Math.max(room, 90)}px` } }, p.cols * tile < 130 ? p.repo.split('/')[1] : p.repo));
        for (const s of p.spots) spots.push({ lamp: s.lamp, band: bandsAt.length - 1, x: x + (s.c + s.s / 2) * tile, y: top + (s.r + s.s / 2) * tile, r: (s.s * tile) / 2, left: x + s.c * tile, top: top + s.r * tile });
        c0 += p.cols + 2;
      }
      y = top + band.rows * tile + share;
    }
    plates.replaceChildren(...names); bandsAt.push(floor + 9); line.style.top = `${ribbon()}px`; line.style.bottom = `${foot + 20}px`; draw();
  }

  /* ---- drawing ---- */
  const ASKING = { count: '?' };
  const disc = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, 7); };
  /** @param as the lamp that was asked shows the answer it gave: { v, count }, or '?' before the visitor has chosen */
  function lampAt(s, { faint, big, as }) {
    const v = as ? as.v : stateOf(s.lamp); const r = Math.max(1.6, s.r * (s.r < 9 ? .72 : .82)) * (big ? 1.06 : 1); const today = as ? as === ASKING : isToday(s.lamp);
    g.globalAlpha = faint ? .16 : 1;
    if (v === 'no_record') { disc(s.x, s.y, r * .8); g.setLineDash([r * .5, r * .34]); g.lineWidth = Math.max(2, r * .22); g.strokeStyle = colour('--slate'); g.stroke(); g.setLineDash([]); return; }
    if (!v && !today) { disc(s.x, s.y, r); g.fillStyle = '#e6ebf2'; g.fill(); g.lineWidth = 1; g.strokeStyle = '#cdd5e1'; g.stroke(); return; } // an empty socket: it has not happened yet
    const count = as ? as.count : s.r > 14 && new Set(s.lamp.list.filter((m) => m.t <= now).map((m) => m.f.branch)).size; let text = '#fff';
    if (today) { const q = r * .93; g.fillStyle = colour('--failed'); g.beginPath(); g.roundRect(s.x - q, s.y - q, q * 2, q * 2, Math.min(3, q * .2)); g.fill(); }
    else if (v === 'seen_before') { disc(s.x, s.y, r * .8); g.fillStyle = '#fff'; g.fill(); g.lineWidth = Math.max(1.6, r * .36); disc(s.x, s.y, r - g.lineWidth / 2); g.strokeStyle = colour('--passed'); g.stroke(); text = colour('--field-seen_before'); }
    else if (v === 'main_broken') { g.fillStyle = colour('--field-main_broken'); const q = r * 1.12; g.beginPath(); g.moveTo(s.x, s.y - q); g.lineTo(s.x + q, s.y + q * .78); g.lineTo(s.x - q, s.y + q * .78); g.closePath(); g.fill(); }
    if (playing && v === 'seen_before') { const age = (now - s.lamp.steps.findLast(([from]) => from <= now)[0]) / (2 * DAY); if (age < 1) { g.globalAlpha = (1 - age) * .8; g.lineWidth = 2.5; g.strokeStyle = colour('--passed'); disc(s.x, s.y, r + 2 + age * 16); g.stroke(); g.globalAlpha = 1; } } // a rerun has just proved it
    if (today || v === 'seen_before' || v === 'main_broken') { /* drawn above */ } else { disc(s.x, s.y, s.r < 9 ? r * .86 : r); g.fillStyle = colour('--ink'); g.fill(); if (s.r > 9) { disc(s.x, s.y, r - 3); g.lineWidth = 1; g.strokeStyle = 'rgb(255 255 255 / .28)'; g.stroke(); } }
    if (count) { g.fillStyle = text; g.font = `700 ${Math.round(r * (count > 99 ? .72 : .86))}px Archivo, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(count, s.x, s.y + (v === 'main_broken' && !today ? r * .28 : 1)); g.textBaseline = 'alphabetic'; }
  }
  /** Draws a part of a line, from its start: that is how a route lights up. A white edge keeps it readable over the lamps. */
  function trace(points, width, ink, share = 1, edge = 3) {
    if (share <= 0) return; let long = 0; for (let i = 1; i < points.length; i++) long += Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]);
    g.lineJoin = 'round'; g.lineCap = 'butt'; if (share < 1) g.setLineDash([long * share, long]);
    g.beginPath(); points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    if (edge) { g.lineWidth = width + edge * 2; g.strokeStyle = '#fff'; g.stroke(); } g.lineWidth = width; g.strokeStyle = ink; g.stroke(); if (share < 1) g.setLineDash([]);
  }
  const inkOf = (v) => (v === 'no_record' || !v ? colour('--slate') : colour(`--field-${v}`));

  /** The answer on the desk belongs to one moment. On any other day the board shows what it knew on that day. */
  const fixed = () => (given && now === given.t ? given : null);
  /** The first day on which each branch that counts had this failure, oldest first. */
  const comers = () => [...Map.groupBy(fixed()?.earlier ?? asked.list.filter((m) => m.t <= now).map((m) => ({ branch: m.f.branch, t: m.t })), (m) => m.branch).values()].map((l) => Math.min(...l.map((m) => m.t))).sort((a, b) => a - b);
  const part = (from, to) => Math.max(0, Math.min(1, (drawn - from) / (to - from)));
  const thick = (n) => Math.min(9, 1.8 + n * .18);
  /** Every branch is a line. They join, so the line that reaches the lamp is as thick as the failure is common. The answer leaves on the other side. */
  function route(s, ends) {
    const v = mode === 'call' ? 'failed_again' : given ? fixed()?.verdict : stateOf(s.lamp) ?? 'no_record'; const ink = colour('--ink'); const from = ribbon(); const bus = floor + 25; const rise = from - 8 - bus;
    if (mode !== 'call' && ends.length) {
      // The lines run to the gutter and up to the row of the lamp. For the lowest row they run straight to the lamp, from both sides.
      const low = s.band === bandsAt.length - 2; const goal = low ? s.x : GUT + 8; const all = ends.map((t, i) => ({ x: X(t), left: X(t) >= goal, on: part((i / ends.length) * .42, (i / ends.length) * .42 + .14) })); const joined = all.filter((j) => j.on === 1).length;
      const lane = bandsAt[s.band + 1]; const end = [s.x, s.y + s.r * .6]; if (low) trace([[s.x, bus + thick(joined) / 2], end], thick(joined), ink, part(.4, .68));
      for (const j of all) { j.to = j.left ? Math.max(goal, j.x - rise) : Math.min(goal, j.x + rise); trace([[j.x, from + 4], [j.x, from - 8], [j.to, bus]], 1.8, ink, j.on, 0); }
      for (const side of [all.filter((j) => j.left), all.filter((j) => !j.left).reverse()]) side.forEach((j, i) => { const n = side.filter((k, m) => m >= i && k.on === 1).length; const next = i ? side[i - 1].to : goal; if (n) trace([[j.to + (j.left ? 1 : -1), bus], [next, bus]], thick(n), ink, 1, 0); });
      if (!low) trace(cut([[all[0].to + 1, bus], [GUT, bus], [GUT, lane], [s.x, lane], end], 8), thick(joined), ink, part(.4, .68));
    }
    const y = on.target(); if (y === null || !v) return;
    const lane = bandsAt[s.band]; const right = W - EDGE / 2; const into = Math.max(8, Math.min(H - 8, y)); const none = v === 'no_record';
    const way = cut([[s.x, s.y - s.r * .6], [s.x, lane], ...(Math.abs(into - lane) < 20 ? [[W, lane]] : [[right, lane], [right, into], [W, into]])]);
    const lit = mode === 'call' ? drawn : ends.length ? part(.7, .95) : drawn;
    if (none && lit === 1) { trace(way, 9, '#fff', 1, 0); g.setLineDash([9, 6]); trace(way, 3.5, inkOf(v), 1, 0); g.setLineDash([]); } else trace(way, none ? 3.5 : mode === 'call' ? 5 : 9, inkOf(v), lit);
  }

  function draw() {
    raf = 0; if (!W) return; const ink = colour('--ink'); const slate = colour('--slate'); const px = X(now); const narrow = W < 620;
    g.clearRect(0, 0, W, H); g.globalAlpha = 1;
    // the panel: white, with the seams of its tiles
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, ribbon());
    for (const s of spots) { g.strokeStyle = '#edf1f6'; g.lineWidth = 1; g.strokeRect(Math.round(s.left) + .5, Math.round(s.top) + .5, Math.round(s.r * 2), Math.round(s.r * 2)); }
    const picked = asked && spots.find((s) => s.lamp === asked);
    const ends = picked && mode !== 'call' ? comers() : []; const out = picked && on.target() !== null; // a route crosses a few lamps in its way, so those step back
    const under = (s) => picked && s.band === picked.band && Math.abs(s.x - picked.x) < s.r + 6 && ((out && s.y < picked.y) || (ends.length > 0 && s.y > picked.y));
    for (const s of spots) if (s !== picked) lampAt(s, { faint: (match && !match.has(s.lamp.key)) || under(s) });
    g.globalAlpha = 1; 
    // the days: how many failures there were, and how many of those a rerun passed
    const base = H - foot - 20; const tall = 34; const wide = Math.max(1.5, (X(start + DAY) - X(start)) - 2);
    days.forEach(([n, ok], i) => { const x = X(start + i * DAY); const later = start + i * DAY > now; const up = (n / peak) * tall; g.fillStyle = later ? '#c6cfdc' : colour('--failed'); g.fillRect(x, base - up, wide, up); if (!later && ok) { const part = (ok / peak) * tall; g.fillStyle = colour('--passed'); g.fillRect(x, base - part, wide, part); } });
    g.font = '500 13px Archivo, sans-serif'; g.fillStyle = slate;
    for (let t = start; t <= stop; t += (narrow ? 14 : 7) * DAY) { const x = X(t); const last = x > W - 28; g.textAlign = t === start ? 'left' : last ? 'right' : 'center'; g.fillText(day.format(t), last ? W - 4 : x, H - foot - 4); }

    // the ribbon: this failure's answer on every day so far, and the days on which it failed
    const top = ribbon(); const mid = top + RIBBON / 2; g.fillStyle = '#dbe1ea'; g.fillRect(x0, top, W - x0 - EDGE, RIBBON);
    if (x0 > 100) { g.textAlign = 'left'; g.font = '650 13px Archivo, sans-serif'; g.fillStyle = ink; g.fillText(!asked ? 'Pick a lamp to see its days' : mode === 'call' ? 'Its history: your call first' : 'This failure, day by day', 20, mid + 5); }
    if (picked) {
      if (mode !== 'call') asked.steps.forEach(([from, v], i) => { if (from >= now) return; const a = X(from); const b = Math.min(px, asked.steps[i + 1] ? X(asked.steps[i + 1][0]) : Infinity); g.fillStyle = inkOf(v); g.fillRect(a, top, Math.max(1, b - a) * part(.0, .42), RIBBON); });
      route(picked, ends);
      const beads = mode === 'call' ? asked.list.filter((m) => m.t === now) : asked.list.filter((m) => m.t <= now);
      beads.forEach((m, i) => { if (drawn < 1 && i / beads.length > part(0, .42)) return; const x = X(m.t); g.fillStyle = '#fff'; if (m.greenAt <= now) { disc(x, mid, 7.5); g.fill(); disc(x, mid, 4.6); g.lineWidth = 3; g.strokeStyle = colour('--passed'); g.stroke(); } else { g.fillRect(x - 6, mid - 6, 12, 12); g.fillStyle = colour('--failed'); g.fillRect(x - 4.5, mid - 4.5, 9, 9); } });
      const s = picked.r < 13 ? { ...picked, r: 13 } : picked; const as = mode === 'call' || (given && drawn < .68 && ends.length) ? ASKING : { v: fixed()?.verdict ?? stateOf(asked) ?? 'no_record', count: ends.length };
      g.globalAlpha = 1; g.fillStyle = '#fff'; disc(s.x, s.y, s.r + 5); g.fill(); g.lineWidth = 2.5; g.strokeStyle = ink; g.stroke(); lampAt(s, { big: true, as });
    }
    if (over && over !== picked) { g.globalAlpha = 1; g.lineWidth = 2; g.strokeStyle = colour('--action'); disc(over.x, over.y, Math.max(over.r, 6) + 2.5); g.stroke(); }
    line.style.transform = `translateX(${px}px)`; date.style.transform = `translateX(${Math.max(-px + 2, Math.min(W - px - date.offsetWidth - 2, -date.offsetWidth / 2))}px)`;
  }
  const redraw = () => { raf ||= requestAnimationFrame(draw); };

  /* ---- the day ---- */
  let told = '';
  function go(t) {
    now = Math.max(start, Math.min(stop, t)); const text = day.format(now); if (text !== told) { told = text; date.textContent = text; line.setAttribute('aria-valuenow', Math.round((now - start) / DAY)); line.setAttribute('aria-valuetext', text); }
    on.day(now); redraw();
  }
  let playing = 0; let lighting = 0;
  const halt = () => { if (!playing) return; cancelAnimationFrame(playing); playing = 0; play.textContent = 'Play the two months'; box.classList.remove('running'); on.day(now, true); };
  /** Two months in about 14 seconds. For people who prefer less motion it moves one week at a time. */
  function run(from = start, to = stop, long = 14_000, ease = (p) => p, done) {
    if (playing) return halt(); if (!done) play.textContent = 'Stop'; box.classList.add('running'); const began = performance.now();
    const tick = (ms) => {
      const p = Math.min(1, Math.max(0, (ms - began) / long)); const t = from + (to - from) * ease(p); go(calm.matches && p < 1 ? Math.max(from, start + Math.floor((t - start) / (7 * DAY)) * 7 * DAY) : t);
      if (p < 1 && box.isConnected) playing = requestAnimationFrame(tick); else { halt(); done?.(); }
    };
    playing = requestAnimationFrame(tick);
  }
  /** Lights the route of the failure that was picked. Returns the time until it reaches the desk. */
  function light() {
    cancelAnimationFrame(lighting); if (calm.matches) { drawn = 1; redraw(); return 0; }
    const long = mode === 'call' || !comers().length ? 650 : given ? 1700 : 1000; drawn = 0;
    const began = performance.now(); const tick = (ms) => { drawn = Math.min(1, Math.max(0, (ms - began) / long)); draw(); if (drawn < 1) lighting = requestAnimationFrame(tick); }; lighting = requestAnimationFrame(tick); return long * .93;
  }
  /** @param answer what decide() said at the moment t, when that is fixed: { verdict, earlier: [{branch, t}] } */
  function ask(key, { how = 'answer', t, answer } = {}) {
    const lamp = byKey.get(key) ?? null; const same = lamp === asked && how === mode; asked = lamp; mode = how; if (t !== undefined) { halt(); go(t); } given = answer ? { ...answer, t: now } : null;
    if (lamp && !same) return light(); redraw(); return 0;
  }

  /* ---- pointer and keys ---- */
  let held = false;
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const near = (x, y, reach) => { let best; let far = reach; for (const s of spots) { const d = Math.hypot(s.x - x, s.y - y) - s.r; if (d < far) { far = d; best = s; } } return best; };
  box.addEventListener('pointerdown', (e) => {
    if (e.button || play.contains(e.target)) return; const [x, y] = at(e); tip.hidden = true;
    if (y > ribbon() - 24 && y < H - foot) { halt(); held = true; box.setPointerCapture(e.pointerId); go(T(x)); line.focus({ preventScroll: true }); e.preventDefault(); }
  });
  box.addEventListener('click', (e) => { const [x, y] = at(e); if (y >= floor || play.contains(e.target)) return; const s = near(x, y, matchMedia('(pointer: coarse)').matches ? 14 : 5); if (s) { halt(); tip.hidden = true; on.pick(s.lamp); } });
  box.addEventListener('pointermove', (e) => {
    const [x, y] = at(e); if (held) return go(T(x)); if (e.pointerType !== 'mouse') return;
    const s = y < floor ? near(x, y, 4) : undefined; box.style.cursor = s ? 'pointer' : y > ribbon() - 24 && y < H - foot && !play.contains(e.target) ? 'ew-resize' : ''; if (s === over) return; over = s ?? null; redraw(); tip.hidden = !s; if (!s) return;
    const v = stateOf(s.lamp); tip.replaceChildren(h('b', {}, s.lamp.name), h('span', {}, mode === 'call' && s.lamp === asked ? 'Your call first. Then you see its history.' : v ? on.words(s.lamp, v, now) : `First failed on ${day.format(s.lamp.list[0].t)}`));
    tip.style.transform = `translate(${Math.max(4, Math.min(W - tip.offsetWidth - 4, s.x + s.r + 8))}px, ${s.y + tip.offsetHeight + 12 > H ? s.y - tip.offsetHeight - 8 : s.y + 8}px)`;
  });
  box.addEventListener('pointerleave', () => { tip.hidden = true; over = null; redraw(); });
  for (const type of ['pointerup', 'pointercancel']) box.addEventListener(type, () => { if (held) { held = false; on.day(now, true); } });
  line.addEventListener('keydown', (e) => {
    const step = { ArrowRight: DAY, ArrowUp: DAY, ArrowLeft: -DAY, ArrowDown: -DAY, PageUp: 7 * DAY, PageDown: -7 * DAY }[e.key]; const to = step ? now + step : { Home: start, End: stop }[e.key];
    if (to === undefined) return; e.preventDefault(); halt(); go(to); on.day(now, true);
  });
  new ResizeObserver(() => { if (box.clientWidth !== W || box.clientHeight !== H) place(); }).observe(box);
  document.fonts?.ready.then(redraw);

  return {
    box, go, halt, run, ask, redraw,
    get now() { return now; },
    get playing() { return Boolean(playing); },
    stateOf,
    count: () => { const n = { later: 0, today: 0 }; for (const s of STATES) n[s] = 0; for (const l of lamps) { const v = stateOf(l); n[v ?? 'later'] = (n[v ?? 'later'] ?? 0) + 1; if (isToday(l)) n.today++; } return n; },
    dim: (keys) => { match = keys; redraw(); },
    point: (key) => { const s = key && spots.find((x) => x.lamp.key === key); if ((s ?? null) !== over) { over = s ?? null; redraw(); } },
  };
}

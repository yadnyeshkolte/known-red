// The dashboard. "serve" reads Meko live, "build" writes a read-only copy that any static host can show.
import { createServer } from 'node:http';
import { readFile, writeFile, cp, mkdir, rm } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRun } from './check.js';
import { replay } from '../eval/run.js';
import { sums } from '../eval/codex.js';
import { december } from '../eval/december.js';
import { idOf } from '../eval/live.js';
import { judged, lifeOf } from './lives.js';
import * as sql from './sql.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const LIB = new Set(['match.js', 'parse.js', 'report.js']); // the rules and the agent's text, shared with the browser
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };
// The same rules for the local server and the public copy: only this site's own files may load, and no other site may frame it.
const SAFE = { 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'" };
const json = async (p) => JSON.parse(await readFile(join(ROOT, p), 'utf8'));

/** How far the live test is (docs/LIVE.md). Its answers are on a branch of the public repo. Without a connection the page leaves this out. */
export async function blindTest(get = fetch) {
  const lines = async (name) => { const r = await get(`https://raw.githubusercontent.com/yadnyeshkolte/known-red/live/${name}`, { signal: AbortSignal.timeout(10_000) }); if (r.status === 404) return []; if (!r.ok) throw new Error(); return (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l)); };
  try {
    const [answers, results] = await Promise.all(['answers.jsonl', 'results.jsonl'].map(lines));
    return answers.length ? { answers: answers.length, since: answers[0].saved, scored: new Set(results.filter((r) => !r.late).map(idOf)).size } : null;
  } catch { return null; }
}

/** The repeats that nobody has explained, counted in Postgres. Without one the page leaves the list out. */
export async function toExplain(all, db = sql) {
  if (!db.ready()) return null;
  try { await db.load(all.failures, all.causes); return { rows: await db.ask(db.NEXT), of: all.failures.length, sql: db.NEXT, engine: db.engine() }; } catch (e) { console.error(`The list of unexplained failures is left out. ${e.message}`); return null; }
}

export async function snapshot(ledger, live) {
  const [all, blind] = await Promise.all([ledger.all(), /Meko/.test(ledger.engine) ? blindTest() : null]); const { causes } = all;
  const failures = all.failures.map(({ kind, rid, ...f }) => f); // the page needs neither, and there are thousands
  const agents = sums(await json('eval/codex.json'));
  const cases = await json('eval/cases.json'); const taken = new Date();
  const test = replay(await json('data/failures.json'), cases).map(({ truth, verdict }) => ({ truth, verdict }));
  const lives = Object.fromEntries([...Map.groupBy(failures, (f) => f.key)].map(([key, list]) => [key, lifeOf(list, +taken)]));
  return { form: 4, live, engine: ledger.engine, taken: taken.toISOString(), failures, causes, lives, shift: judged(failures, cases), test, agents, december: december(), blind, next: await toExplain(all) };
}

export async function build(ledger) {
  const out = join(ROOT, 'dist');
  await rm(out, { recursive: true, force: true });
  await cp(join(ROOT, 'web'), out, { recursive: true });
  await mkdir(join(out, 'lib'), { recursive: true });
  for (const f of LIB) await cp(join(ROOT, 'src', f), join(out, 'lib', f));
  const data = await snapshot(ledger, false);
  await writeFile(join(out, 'data.json'), JSON.stringify(data));
  await writeFile(join(out, '_headers'), ['/*', ...Object.entries(SAFE).map(([k, v]) => `  ${k}: ${v}`), ''].join('\n')); // read by Cloudflare Pages
  return `Wrote dist/ with ${data.failures.length} failures and ${data.causes.length} causes from ${data.engine}.`;
}

/** Keeps the answer of a slow read. The time starts when the read is done, so a read that takes longer than `ms` is not started again and again. */
export function keepFor(ms, read, now = Date.now) {
  let kept = null;
  return {
    get() {
      if (kept && now() <= kept.until) return kept.value;
      const mine = kept = { until: Infinity, value: read() };
      mine.value.then(() => { mine.until = now() + ms; }, () => { if (kept === mine) kept = null; });
      return mine.value;
    },
    drop() { kept = null; },
  };
}

export function handler(ledger, port, check = checkRun) {
  const data = keepFor(60_000, () => snapshot(ledger, true));
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  const handle = async (req, res) => {
    const send = (code, body, type = TYPES['.json']) => {
      res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...SAFE });
      res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
    };
    try {
      // Only this computer's own pages may talk to it: another website cannot spend your Meko searches.
      if (!hosts.has(req.headers.host)) return send(403, { error: 'Open this page on localhost.' });
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/api/check') {
        if (req.method !== 'POST' || req.headers['content-type'] !== 'application/json') return send(405, { error: 'Send JSON with POST.' });
        let body = '';
        for await (const part of req) { body += part; if (body.length > 2000) return send(413, { error: 'Too long.' }); }
        let link;
        try { link = JSON.parse(body).link; } catch { return send(400, { error: 'That is not JSON.' }); }
        try { const r = await check(ledger, link); data.drop(); return send(200, r); } catch (e) { return send(400, { error: e.message }); }
      }
      if (req.method !== 'GET') return send(405, { error: 'Not allowed.' });
      if (path === '/data.json') return send(200, await data.get());
      const lib = path.match(/^\/lib\/([\w.]+)$/)?.[1];
      if (lib) return LIB.has(lib) ? send(200, await readFile(join(ROOT, 'src', lib)), TYPES['.js']) : send(404, { error: 'Not found.' });
      const base = join(ROOT, 'web'); const file = normalize(join(base, path === '/' ? 'index.html' : decodeURIComponent(path)));
      if (!file.startsWith(base + sep)) return send(404, { error: 'Not found.' });
      return send(200, await readFile(file), TYPES[extname(file)] ?? 'application/octet-stream');
    } catch (e) {
      return send(e.code === 'ENOENT' || e.code === 'EISDIR' ? 404 : 500, { error: e.code === 'ENOENT' ? 'Not found.' : 'Something went wrong. See the terminal.' }), e.code !== 'ENOENT' && console.error(e);
    }
  };
  return Object.assign(handle, { warm: () => data.get().catch(() => {}) });
}

export function serve(ledger, port) {
  const handle = handler(ledger, port);
  createServer(handle).listen(port, '127.0.0.1', () => {
    console.log(`Known Red is open at http://127.0.0.1:${port} (reading ${ledger.engine})`);
    handle.warm();
  }).on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Try --port ${port + 1}.` : e.message); process.exitCode = 1; });
}

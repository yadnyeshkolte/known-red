import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { handler, keepFor } from '../src/server.js';

test('the local server only answers its own pages', async (t) => {
  const seen = [];
  const server = createServer((q, s) => handle(q, s)).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address();
  const handle = handler({ all: async () => ({ failures: [], causes: [] }), engine: 'test' }, port, async (_, link) => { seen.push(link); return { ok: true }; });
  const ask = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((ok) => {
    const q = request({ port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, (s) => { let t = ''; s.on('data', (d) => { t += d; }).on('end', () => ok({ code: s.statusCode, text: t })); });
    q.end(body);
  });
  assert.equal((await ask('/')).code, 200);
  assert.equal((await ask('/lib/match.js')).code, 200);
  assert.equal((await ask('/lib/report.js')).code, 200);
  assert.equal((await ask('/lib/meko.js')).code, 404);
  assert.equal((await ask('/..%2f.env')).code, 404);
  assert.equal((await ask('/data.json', { headers: { host: 'evil.example' } })).code, 403);
  assert.equal((await ask('/api/check', { method: 'POST', body: '{"link":"x"}', headers: { 'content-type': 'text/plain' } })).code, 405);
  assert.equal((await ask('/api/check', { method: 'POST', body: '{"link":"x"}', headers: { 'content-type': 'application/json' } })).code, 200);
  assert.deepEqual(seen, ['x']);
});

test('the page and the data it reads have the same form number', () => {
  const form = (file, find) => readFileSync(new URL(file, import.meta.url), 'utf8').match(find)[1];
  assert.equal(form('../web/app.js', /const FORM = (\d+)/), form('../src/server.js', /form: (\d+)/));
});

test('a slow read is not started twice, and its minute starts when it is done', async () => {
  let now = 0; let reads = 0; let done; let fail;
  const cached = keepFor(60, () => { reads++; return new Promise((ok, no) => { done = ok; fail = no; }); }, () => now);
  const first = cached.get(); now = 90; const second = cached.get(); // reading thousands of records can take longer than the minute itself
  assert.equal(reads, 1); done('a'); assert.deepEqual(await Promise.all([first, second]), ['a', 'a']);
  now = 140; await cached.get(); assert.equal(reads, 1);
  now = 151; const third = cached.get(); assert.equal(reads, 2);
  fail(new Error('gone')); await assert.rejects(third); cached.get(); assert.equal(reads, 3); // a failed read is not kept
  cached.drop(); cached.get(); assert.equal(reads, 4); // something new was saved
});

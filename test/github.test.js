import { test } from 'node:test';
import assert from 'node:assert/strict';
import { steady, logOf, allJobs } from '../src/github.js';

const fails = (...errors) => { let n = 0; const f = async () => { n++; const e = errors.shift(); if (e) throw new Error(e); return 'ok'; }; f.calls = () => n; return f; };

test('a dropped connection to GitHub is tried again, a clear refusal is not', async () => {
  const drop = fails('GitHub: read tcp: connection reset by peer', 'GitHub: gh: Bad gateway (HTTP 502)');
  assert.equal(await steady(drop, 0), 'ok'); assert.equal(drop.calls(), 3);
  const gone = fails('GitHub: gh: Not Found (HTTP 404)');
  await assert.rejects(steady(gone, 0), /404/); assert.equal(gone.calls(), 1);
  const down = fails(...Array(9).fill('GitHub: timeout'));
  await assert.rejects(steady(down, 0), /timeout/); assert.equal(down.calls(), 4);
});

test('only a log that GitHub has deleted counts as gone', async () => {
  assert.equal(await logOf(async () => 'the log'), 'the log');
  assert.equal(await logOf(async () => { throw new Error('GitHub: gh: Not Found (HTTP 404)'); }), null);
  assert.equal(await logOf(async () => { throw new Error('GitHub: gh: Gone (HTTP 410)'); }), null);
  await assert.rejects(logOf(async () => { throw new Error('GitHub: gh: API rate limit exceeded (HTTP 403)'); }), /rate limit/);
});

test('a run with more than 100 jobs is read to the end', async () => {
  const all = Array.from({ length: 230 }, (_, i) => ({ id: i }));
  const page = async (p) => ({ total_count: 230, jobs: all.slice((p - 1) * 100, p * 100) });
  assert.deepEqual(await allJobs(page), { jobs: all, total: 230 });
  assert.deepEqual(await allJobs(async () => ({ total_count: 5, jobs: [] })), { jobs: [], total: 5 }); // GitHub says 5 and gives none: stop, and keep the count
});

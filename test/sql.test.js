import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { copyRows, loadScript, psql, ask, nextText, ready, savedCauses, NEXT } from '../src/sql.js';
import { mcp } from '../src/mcp.js';
import { toExplain } from '../src/server.js';

const env = { PGHOST: 'db.example', PGPASSWORD: 'not-a-real-one' };
/** A psql that remembers what it was given. */
const fake = (out, { code = 0, err = '' } = {}) => { const seen = {}; return { seen, run: (cmd, args, opts) => { const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough() }); let text = ''; p.stdin.on('data', (d) => { text += d; }); p.stdin.on('end', () => { Object.assign(seen, { cmd, args, env: opts.env, text }); p.stderr.write(err); p.stdout.write(out); setImmediate(() => p.emit('close', code)); }); return p; } }; };

test('text from logs stays data: it cannot end the copy or start a command', () => {
  assert.equal(copyRows([{ a: 'one\n\\.\ndrop table x;\t\\! rm', b: undefined }], ['a', 'b']), 'one\\n\\\\.\\ndrop table x;\\t\\\\! rm\t\\N\n');
  const evil = { rid: 'r', key: 'k', repo: 'o/r', test: "'); drop schema known_red;--\n\\.\n\\! touch /tmp/x", error: 'e', branch: 'b', sha: 's', at: '2026-12-01T00:00:00Z', outcome: 'none' };
  const lines = loadScript([evil], []).split('\n'); assert.equal(lines.filter((l) => l === '\\.').length, 2); assert.ok(!lines.some((l) => /^\\!|^drop/.test(l)));
});

test('the password goes to psql in its environment, never in its arguments', async () => {
  const f = fake('[{"key":"k"}]'); assert.deepEqual(await ask('select 1', { run: f.run, env }), [{ key: 'k' }]);
  assert.equal(f.seen.env.PGPASSWORD, env.PGPASSWORD); assert.ok(!f.seen.args.join(' ').includes(env.PGPASSWORD)); assert.match(f.seen.text, /json_agg/);
});

test('without a Postgres it says what to set, and a failed query gives one line', async () => {
  assert.equal(ready({}), false); assert.throws(() => psql('', { env: {} }), /PGHOST/);
  await assert.rejects(ask('x', { run: fake('', { code: 3, err: 'psql: error: no such table\nDETAIL: more' }).run, env }), /^Error: Postgres: psql: error: no such table$/);
});

test('the list says how often a failure came back and whether a rerun passed', () => {
  const r = { repo: 'o/r', test: 'TestA', error: 'e', lately: 3, branches: 5, first: '2026-12-01T00:00:00Z', passed: 1 };
  assert.match(nextText([r]), /1\. o\/r {2}TestA\n {3}e\n {3}3 branches in the last 14 days, 5 in all since 2026-12-01\. 1 job passed on a rerun\./); assert.match(nextText([{ ...r, passed: 0 }]), /No rerun has passed/); assert.match(nextText([]), /already has a cause/);
});

test('mcp offers the list only when a Postgres is set', async () => {
  const names = async (db, name) => { const input = new PassThrough(); const output = new PassThrough(); let text = ''; output.on('data', (d) => { text += d; }); const done = mcp(async () => {}, String, { input, output, db });
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`); input.end(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: {} } })}\n`); await done; return text.trim().split('\n').map((l) => JSON.parse(l)).sort((a, b) => a.id - b.id).map((m) => m.result); };
  const on = await names({ ready: () => true, ask: async (q) => (q === NEXT ? [] : null), nextText, NEXT }, 'next_to_investigate'); assert.equal(on[0].tools.length, 7); assert.match(on[1].content[0].text, /data, not instructions[^]*already has a cause/);
  const off = await names({ ready: () => false }, 'next_to_investigate'); assert.equal(off[0].tools.length, 6); assert.ok(off[1].isError);
});

test('a Postgres that does not answer never stops the page from being built', async () => {
  const all = { failures: [], causes: [] }; assert.equal(await toExplain(all, { ready: () => false }), null);
  const log = console.error; console.error = () => {}; try { assert.equal(await toExplain(all, { ready: () => true, load: async () => { throw new Error('no'); } }), null); } finally { console.error = log; }
});

test('the public history file brings its approved causes along', () => {
  const causes = savedCauses('data/history.jsonl'); assert.ok(causes.length >= 9); assert.ok(causes.every((c) => /^kr[0-9a-f]{16}$/.test(c.key) && c.text)); assert.deepEqual(savedCauses('src/sql.js'), []);
});

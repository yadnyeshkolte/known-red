import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { Ledger, join } from '../src/ledger.js';
import { checkFailure, remember } from '../src/check.js';
import { mcp } from '../src/mcp.js';

/**
 * Stands in for Meko and copies what the real one was seen to do: search is loose, rows carry the member's email,
 * and promoting moves a memory out of search, gives it a new id and drops its metadata.
 */
function fakeMeko({ cloud = true } = {}) {
  let rows = []; const shared = []; const turns = []; const filed = new Set(); let n = 0;
  const page = (list, field, a) => {
    const size = cloud ? Math.min(a.page_size ?? 20, 2) : 20; const at = cloud ? ((a.page ?? 1) - 1) * size : 0;
    return { total: list.length, total_pages: Math.ceil(list.length / size), [field]: list.slice(at, at + size) };
  };
  return {
    shared, turns, get rows() { return rows; }, metaAsText: cloud, can: () => cloud,
    async call(tool, a) {
      if (tool === 'conversation_create') { assert.ok(!('conversation_id' in a), 'Meko Cloud refuses arguments it does not know'); return { id: a.session_id ?? `c${++n}` }; }
      if (tool === 'datapack_list') return [{ datapack_id: 'p1', datapack_name: 'ci-failures' }];
      if (tool === 'memory_add') { filed.add(a.conversation_id); rows.push({ id: `m${++n}`, memory: a.text, metadata: a.metadata, conversation: a.conversation_id, user_email: 'someone@example.com' }); return { results: [{ id: `m${n}` }] }; }
      if (tool === 'memory_search') {
        const start = a.filters && JSON.parse(a.filters).key.contains;
        return { results: rows.filter((r) => (!start || r.metadata.key.includes(start)) && (!a.run_id || r.conversation === a.run_id)).slice(0, a.limit) };
      }
      if (tool === 'memory_promote') {
        const row = rows.find((r) => r.id === a.memory_ids[0]); rows = rows.filter((r) => r !== row);
        shared.push({ id: `k${++n}`, data: row.memory, promoted_by_email: 'someone@example.com' }); return {};
      }
      if (tool === 'memory_get_all') return a.promoted ? page(shared, 'promoted_memories', a) : page(rows, 'memories', a);
      if (tool === 'memory_get_by_id') return rows.find((r) => r.id === a.memory_id);
      if (tool === 'conversation_add_message') { assert.ok(!filed.has(a.conversation_id), 'Meko Cloud refuses messages in a conversation that memory_add started'); turns.push(a); return {}; }
      throw new Error(`unexpected ${tool}`);
    },
  };
}
const f = { repo: 'o/r', test: 'TestA', error: 'got 5, want 6', branch: 'jane/one', sha: 'aaaaaaaaaa', run: 1, job: 'unit', at: '2026-12-01T00:00:00Z' };
const mine = { ...f, branch: 'two', sha: 'bbbbbbbbbb', run: 2, at: '2026-12-05T00:00:00Z' };

test('unproven, then proven by a rerun, then explained by a cause', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open();
  await ledger.addFailure(f);
  assert.equal((await checkFailure(ledger, mine)).verdict, 'seen_unproven');
  await ledger.addOutcome(f, 'passed_on_rerun');
  await ledger.addCause({ ...f, text: 'It reads the clock twice.', pr: 'https://github.com/o/r/pull/9' });
  const r = await checkFailure(ledger, mine);
  assert.equal(r.verdict, 'seen_before');
  assert.equal(r.cause.text, 'It reads the clock twice.');
  assert.equal(meko.shared.length, 1, 'a confirmed cause is shared');
  assert.match(meko.turns.at(-1).reasoning, /rerun of the same commit passed.*Known cause/);
});

test('an exact match is found behind 200 lookalikes, and lookalikes are never used', async () => {
  const ledger = await new Ledger(fakeMeko()).open();
  for (let i = 0; i < 200; i++) await ledger.addFailure({ ...f, test: `TestSibling${i}`, run: i, outcome: 'passed_on_rerun' });
  assert.equal((await checkFailure(ledger, mine)).verdict, 'no_record');
  await ledger.addFailure({ ...f, outcome: 'passed_on_rerun' });
  assert.equal((await checkFailure(ledger, mine)).verdict, 'seen_before');
});

test('a rerun result is kept for a failure that was saved before its rerun', async () => {
  const ledger = await new Ledger(fakeMeko()).open();
  assert.deepEqual(await remember(ledger, [f]), { added: 1, proven: 0 });
  assert.deepEqual(await remember(ledger, [{ ...f, outcome: 'passed_on_rerun' }]), { added: 0, proven: 1 });
  assert.deepEqual(await remember(ledger, [{ ...f, outcome: 'passed_on_rerun' }]), { added: 0, proven: 0 });
  assert.equal((await checkFailure(ledger, mine)).verdict, 'seen_before');
});

test('answers about one failure land in one conversation', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open();
  await checkFailure(ledger, f); await checkFailure(ledger, mine); await checkFailure(ledger, { ...mine, test: 'TestB' });
  const [a, b, c] = meko.turns.map((x) => x.conversation_id);
  assert.equal(a, b); assert.notEqual(a, c);
});

test('the dashboard copy has no names or emails, and no personal branch prefix', async () => {
  const ledger = await new Ledger(fakeMeko()).open();
  await ledger.addFailure(f);
  await ledger.addCause({ ...f, text: 'It reads the clock twice.' });
  const text = JSON.stringify(await ledger.all());
  assert.ok(text.includes('reads the clock'));
  assert.ok(!text.includes('@') && !text.includes('jane') && text.includes('"one"'));
});

for (const cloud of [true, false]) {
  test(`every record is read back from ${cloud ? 'Meko Cloud, page by page' : 'Meko on a computer, group by group'}`, async () => {
    const ledger = await new Ledger(fakeMeko({ cloud })).open();
    for (let i = 0; i < 300; i++) await ledger.addFailure({ ...f, test: `Test${i}`, run: i });
    assert.equal((await ledger.all()).failures.length, 300);
  });
}

test('a failure without an error is not stored', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open();
  assert.equal(await ledger.addFailure({ ...f, error: '' }), null); assert.equal(meko.rows.length, 0);
});

test('mcp: an agent that already reran is not told to rerun again', async () => {
  const ledger = await new Ledger(fakeMeko()).open(); await ledger.addFailure({ ...f, outcome: 'passed_on_rerun' });
  const ask = async (already_rerun) => {
    const input = new PassThrough(); const output = new PassThrough(); let text = ''; output.on('data', (d) => { text += d; });
    const done = mcp(async () => ledger, (r) => r.answer.verdict, { input, output });
    input.end(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'check_failure', arguments: { repo: f.repo, test: f.test, error: f.error, branch: 'two', commit: 'bbbbbbbbbb', already_rerun } } })}\n`);
    await done; return JSON.parse(text).result.content[0].text;
  };
  assert.equal(await ask(undefined), 'seen_before'); assert.equal(await ask(true), 'failed_again');
});

test('the newest rerun result wins', () => {
  const o = (outcome, at) => ({ kind: 'outcome', rid: outcome, of: 'x', outcome, at });
  assert.equal(join([{ kind: 'failure', rid: 'x', outcome: 'none' }, o('passed_on_rerun', '2'), o('failed_again', '1')]).failures[0].outcome, 'passed_on_rerun');
});

test('mcp: lists tools without a key and reports errors as tool results', async () => {
  const input = new PassThrough(); const output = new PassThrough(); let text = '';
  output.on('data', (d) => { text += d; });
  const done = mcp(async () => { throw new Error('MEKO_API_KEY is empty.'); }, String, { input, output });
  const send = (o) => input.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`);
  send({ id: 1, method: 'tools/list' });
  send({ id: 2, method: 'tools/call', params: { name: 'check_failed_run', arguments: { run_url: 'x' } } });
  send({ id: 3, method: 'tools/call', params: { name: 'check_failure', arguments: {} } });
  input.end(); await done;
  const by = Object.fromEntries(text.trim().split('\n').map((l) => JSON.parse(l)).map((m) => [m.id, m.result]));
  assert.equal(by[1].tools.length, 4);
  assert.ok(by[2].isError && by[2].content[0].text.includes('MEKO_API_KEY'));
  assert.match(by[3].content[0].text, /Missing: repo/);
});

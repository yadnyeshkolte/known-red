import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { Ledger, join, toRecord } from '../src/ledger.js';
import { explained, firstRerunOf } from '../src/github.js';
import { checkFailure, remember, save } from '../src/check.js';
import { mcp } from '../src/mcp.js';
import { report } from '../src/report.js';
import { saveNote, similarFixes, gaps, openGaps, replayGaps, question } from '../src/notes.js';

/**
 * Stands in for Meko and copies what the real one was seen to do: search is loose, rows carry the member's email,
 * and promoting moves a memory out of search, gives it a new id and drops its metadata.
 * as(user) is a second person with a key of their own: search, opening a record and joining a conversation reach only
 * your own, and only the owner's list shows everyone's records.
 */
function fakeMeko({ cloud = true } = {}) {
  const docs = new Map(); const files = new Map(); const weak = []; const opened = [];
  let rows = []; const shared = []; const turns = []; const filed = new Set(); let n = 0;
  const page = (list, field, a) => {
    const size = cloud ? Math.min(a.page_size ?? 20, 2) : 20; const at = cloud ? ((a.page ?? 1) - 1) * size : 0;
    return { total: list.length, total_pages: Math.ceil(list.length / size), [field]: list.slice(at, at + size) };
  };
  const started = new Map();
  const as = (user) => ({
    as, docs, opened, async upload(slot, bytes) { docs.set(slot.key, String(bytes)); },
    shared, turns, weak, get rows() { return rows; }, metaAsText: cloud, can: (tool, argument) => (argument === 'filters' ? !cloud : cloud),
    async call(tool, a) {
      const own = (row) => row.user === user;
      if (tool === 'conversation_create') { assert.ok(!('conversation_id' in a), 'Meko Cloud refuses arguments it does not know'); const id = a.session_id ?? `c${++n}`; if ((started.get(id) ?? user) !== user) throw new Error(`conversation_create: Conversation ${id} not found`); started.set(id, user); return { id }; }
      if (tool === 'datapack_list') return [{ datapack_id: 'p1', datapack_name: 'ci-failures' }];
      if (tool === 'memory_add') { filed.add(a.conversation_id); rows.push({ id: `m${++n}`, user, memory: a.text, metadata: a.metadata, conversation: a.conversation_id, user_email: 'someone@example.com' }); return { results: [{ id: `m${n}` }] }; }
      if (tool === 'memory_search') {
        const parts = a.filters ? [JSON.parse(a.filters)].flatMap((f) => f.AND ?? [f]) : []; // {key:{contains}}, {key} or {rid:{nin}}
        const fits = (m) => parts.every((p) => (p.rid ? !p.rid.nin.includes(m.rid) : p.key.contains ? m.key.includes(p.key.contains) : m.key === p.key));
        const near = (r) => !r.memory.includes('TestOdd') || a.query.includes('test failed with') || a.query.includes('TestOdd'); // Meko leaves out memories that are too far from the question
        return { results: rows.filter((r) => own(r) && near(r) && fits(r.metadata) && (!a.run_id || r.conversation === a.run_id)).slice(0, cloud ? a.limit : Math.min(a.limit, 100)) };
      }
      if (tool === 'memory_promote') {
        const row = rows.find((r) => r.id === a.memory_ids[0]); rows = rows.filter((r) => r !== row);
        shared.push({ id: `k${++n}`, data: row.memory, promoted_by_email: 'someone@example.com' }); return {};
      }
      if (tool === 'memory_get_all') return a.promoted ? page(shared, 'promoted_memories', a) : { ...page(rows.filter((r) => (user === 'owner' ? !a.user_id || r.user === a.user_id : own(r))).map((r) => ({ id: r.id, data: r.memory, is_mine: own(r), user_id: r.user, user_email: 'someone@example.com' })), 'memories', a), criteria: { user_id: a.mine ? user : undefined }, ...(user === 'owner' && !a.user_id && { authors: [...Map.groupBy(rows, (r) => r.user)].map(([user_id, l]) => ({ user_id, user_email: 'someone@example.com', count: l.length })) }) }; // run_id is ignored here, as in the real one
      if (tool === 'memory_get_by_id') opened.push(a.memory_id);
      if (tool === 'memory_get_by_id') { const row = rows.find((r) => r.id === a.memory_id && own(r)); if (!row) throw new Error('memory_get_by_id: No memory found'); return row; }
      if (tool === 'artifact_put') { const h = createHash('sha256').update(a.content_base64, 'base64').digest('hex'); files.set(h, a.content_base64); return { content_hash: h, filename: a.filename }; }
      if (tool === 'artifact_get') { if (!files.has(a.content_hash)) throw new Error('no artifact with that hash in this datapack'); return { content_base64: files.get(a.content_hash) }; }
      const hits = (q) => [...docs.values()].filter((d) => d.startsWith(`# ${q}`)).map((d) => ({ chunk_text: d }));
      if (tool === 'knowledgebase_upload_document') return { key: a.content_hash, already_uploaded: docs.has(a.content_hash) };
      if (tool === 'knowledgebase_document_status') return { state: 'completed' };
      if (tool === 'context_search') { const found = [...hits(a.query), ...(cloud ? [] : shared.map((s) => ({ chunk_text: s.data })))]; if (!found.length) weak.push({ id: `w${++n}`, query: a.query, band: 'low' }); return { results: { knowledge_base: found }, match_quality: found.length ? 'high' : 'low' }; }
      if (tool === 'selflearning_query_log') { assert.ok(!('agent_id' in a), 'Meko Cloud refuses arguments it does not know'); return { rows: weak.filter((w) => a.band.split(',').includes(w.band)), has_more: false }; }
      if (tool === 'selflearning_shortfalls') return { searches: weak.map((w) => ({ query: w.query, latest_run: w.ran ? { band: w.ran } : null })), has_more: false };
      if (tool === 'selflearning_verify') weak.find((w) => w.id === a.log_id).ran = hits(weak.find((w) => w.id === a.log_id).query).length ? 'high' : 'low';
      if (tool === 'selflearning_verify') return { before: { band: weak.find((w) => w.id === a.log_id).band }, after: { band: hits(weak.find((w) => w.id === a.log_id).query).length ? 'high' : 'low' } };
      if (tool === 'conversation_add_message') { assert.ok(!filed.has(a.conversation_id), 'Meko Cloud refuses messages in a conversation that memory_add started'); turns.push(a); return {}; }
      throw new Error(`unexpected ${tool}`);
    },
  });
  return as('owner');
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
  assert.match(meko.turns.at(-1).reasoning, /rerun of the same commit passed.*Known cause reused: It reads the clock twice. \(https/);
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
  assert.equal(by[1].tools.length, 6);
  assert.ok(!by[1].tools.some((t) => /approve|review/.test(t.name)), 'an agent cannot approve its own finding');
  assert.ok(by[2].isError && by[2].content[0].text.includes('MEKO_API_KEY'));
  assert.match(by[3].content[0].text, /Missing: repo/);
});

/** One agent session over MCP: says who it is, calls the tools in order and returns their texts. */
async function agent(ledger, name, ...calls) {
  const texts = [];
  for (const [tool, args] of calls) {
    const input = new PassThrough(); const output = new PassThrough(); let text = ''; output.on('data', (d) => { text += d; });
    const done = mcp(async () => ledger, report, { input, output });
    input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name } } })}\n`);
    input.end(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } })}\n`);
    await done; texts.push(text.trim().split('\n').map((l) => JSON.parse(l)).find((m) => m.id === 2).result.content[0].text);
  }
  return texts;
}
const asked = { repo: f.repo, test: f.test, error: f.error, branch: 'two', commit: 'bbbbbbbbbb' };
const found = { repo: f.repo, test: f.test, error: f.error, cause: 'It reads the clock twice.', pull_request: 'https://github.com/o/r/pull/9' };

test('what one agent finds reaches another agent only after a person approves it', async () => {
  const ledger = await new Ledger(fakeMeko()).open(); await ledger.addFailure({ ...f, outcome: 'passed_on_rerun' });
  assert.match((await agent(ledger, 'claude-code', ['record_cause', found]))[0], /once a person approves/);
  assert.doesNotMatch((await agent(ledger, 'codex', ['check_failure', asked]))[0], /clock/);
  const [p] = await ledger.proposals();
  assert.equal(p.by, 'claude-code');
  await ledger.review(p, true);
  assert.match((await agent(ledger, 'codex', ['check_failure', asked]))[0], /Known cause: It reads the clock twice.*Found by claude-code, approved by a person/);
  assert.equal((await ledger.proposals()).length, 0);
});

test('a rejected cause is never shown and leaves the list', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open(); await ledger.addFailure({ ...f, outcome: 'passed_on_rerun' });
  await agent(ledger, 'claude-code', ['record_cause', found]);
  await ledger.review((await ledger.proposals())[0], false);
  assert.equal((await ledger.proposals()).length, 0); assert.equal(meko.shared.length, 0);
  assert.doesNotMatch((await agent(ledger, 'codex', ['check_failure', asked]))[0], /clock/);
});

test('a search that found only part of an answer is run again too', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open(); const cause = { ...f, text: 'It reads the clock twice.' };
  meko.weak.push({ id: 'partly', query: question(f), band: 'mid' }, { id: 'fine', query: question(f), band: 'high' });
  await saveNote(ledger, cause, { every: 1 });
  assert.deepEqual((await gaps(ledger)).map((g) => [g.query, g.band, g.times]), [[question(f), 'mid', 1]], 'a strong match needs nothing');
  assert.deepEqual(await replayGaps(ledger, cause), [{ query: question(f), before: 'mid', after: 'high' }]);
  assert.deepEqual(await openGaps(ledger), [], 'a closed gap leaves the list');
  meko.weak.push({ id: 'again', query: 'TestB: boom', band: 'mid' }, { id: 'worse', query: 'TestB: boom', band: 'low' });
  assert.deepEqual((await openGaps(ledger)).map((g) => [g.query, g.band, g.times]), [['TestB: boom', 'low', 2]], 'the worst grade counts');
});

test('a search that found nothing is run again after the missing note is saved', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open(); const cause = { ...f, text: 'It reads the clock twice.' };
  assert.deepEqual((await similarFixes(ledger, f)).notes, []);
  assert.deepEqual((await gaps(ledger)).map((g) => g.query), [question(f)]);
  assert.equal(await saveNote(ledger, cause, { every: 1 }), true);
  assert.equal(await saveNote(ledger, cause, { every: 1 }), true); assert.equal(meko.docs.size, 1, 'one copy');
  assert.deepEqual(await replayGaps(ledger, cause), [{ query: question(f), before: 'low', after: 'high' }]);
  const line = (n) => ({ ...f, test: 'TestLine', error: `a_test.go:${n}: got ${n}, want 6` });
  await similarFixes(ledger, line(367));
  assert.equal((await replayGaps(ledger, line(376))).length, 1, 'another line number is still the same failure');
  assert.match((await agent(ledger, 'codex', ['find_similar_fixes', { test: f.test, error: f.error }]))[0], /do not show that yours has the same cause[^]*clock twice/);
});

test('a corrected cause replaces the earlier one by the same agent, also after a person has decided', async () => {
  const ledger = await new Ledger(fakeMeko()).open(); ledger.by = 'codex';
  const wait = () => new Promise((done) => setTimeout(done, 3));
  await ledger.propose({ ...f, text: 'It is a race, and that is certain.' }); await wait();
  await ledger.propose({ ...f, text: 'It is a race. The log does not show the order.' }); await wait();
  ledger.by = 'claude-code'; await ledger.propose({ ...f, text: 'The port is taken.' });
  const list = await ledger.proposals();
  assert.deepEqual(list.map((p) => [p.by, p.text, p.replaced]), [['codex', 'It is a race. The log does not show the order.', ['It is a race, and that is certain.']], ['claude-code', 'The port is taken.', []]]);
  await ledger.review(list[0], false);
  assert.deepEqual((await ledger.proposals()).map((p) => p.by), ['claude-code'], 'the earlier wording does not come back');
});

test('a proposal needs a real pull request link', async () => {
  const ledger = await new Ledger(fakeMeko()).open();
  await assert.rejects(ledger.propose({ ...f, text: 'x', pr: 'javascript:alert(1)' }), /github.com/);
});

test('an approved cause reaches the next agent even when no failure was saved', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open();
  await agent(ledger, 'claude-code', ['record_cause', found]);
  await ledger.review((await ledger.proposals())[0], true);
  const [text] = await agent(ledger, 'codex', ['check_failure', asked]);
  assert.match(text, /No earlier record[^]*Known cause: It reads the clock twice[^]*proves nothing either way/);
  await new Promise((r) => setTimeout(r, 5)); await ledger.addCause({ ...f, text: 'Newer finding.' }); meko.shared.reverse(); ledger.shared = undefined; // newest first now
  assert.match((await agent(ledger, 'codex', ['check_failure', asked]))[0], /Newer finding/, 'the newest cause wins, in any list order');
  assert.match(meko.turns.at(-2).reasoning, /Known cause reused.*pull\/9.*Found by claude-code.*Asked by codex/);
});

test('a long error keeps its match after approval, and 60 finished reviews do not block the next one', async () => {
  const ledger = await new Ledger(fakeMeko({ cloud: false })).open(); const long = { ...f, error: Array.from({ length: 30 }, (_, i) => `${'abcdefghij'[i % 10].repeat(40)}x`).join(' ') };
  for (let i = 0; i < 60; i++) { await ledger.propose({ ...f, test: `TestDone${i}`, text: 'x' }); await ledger.review((await ledger.proposals())[0], false); }
  await ledger.propose({ ...long, text: 'It reads the clock twice.' });
  await ledger.review((await ledger.proposals())[0], true);
  assert.equal((await ledger.find(long)).causes.length, 1);
});

test('similar fixes never show a raw record', async () => {
  const ledger = await new Ledger(fakeMeko({ cloud: false })).open(); const cause = { ...f, text: 'It reads the clock twice.' };
  await saveNote(ledger, cause, { every: 1 }); await ledger.addCause(cause);
  const { notes } = await similarFixes(ledger, f);
  assert.equal(notes.length, 1); assert.doesNotMatch(notes[0], /Record: /);
});

test('reading everything opens only the records that were saved before their text held them', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open();
  for (let i = 0; i < 5; i++) await ledger.addFailure({ ...f, test: `Test${i}` });
  await ledger.propose({ ...f, text: 'It reads the clock twice.' });
  const read = async (what) => (await new Ledger(meko).open())[what]();
  assert.equal((await read('proposals')).length, 1); assert.equal((await read('all')).failures.length, 5); assert.equal(meko.opened.length, 0);
  for (const row of meko.rows.slice(-3)) row.memory = row.memory.split('\nRecord: ')[0]; // two failures and the proposal, as saved before 28 December 2026
  assert.equal((await read('proposals')).length, 1); assert.equal(meko.opened.length, 1);
  assert.equal((await read('all')).failures.length, 5); assert.equal(meko.opened.length, 4);
});

test('the time a rerun finished is kept, also when the result came after the failure was saved', async () => {
  const ledger = await new Ledger(fakeMeko()).open(); const rerunAt = '2026-12-01T03:00:00Z';
  await remember(ledger, [{ ...f, outcome: 'passed_on_rerun', rerunAt }, { ...mine }]); await remember(ledger, [{ ...mine, outcome: 'failed_again', rerunAt }]);
  assert.deepEqual((await ledger.all()).failures.map((r) => [r.outcome, r.rerunAt]).sort(), [['failed_again', rerunAt], ['passed_on_rerun', rerunAt]]);
});

/** Two people, each with a key of their own, in one datapack. */
async function team() { const meko = fakeMeko(); const mate = meko.as('mate'); return { meko, mate, owner: await new Ledger(meko).open(), second: await new Ledger(mate).open() }; }

test('a second person gets an answer after the first one asked, and their own answers stay together', async () => {
  const { meko, owner, second } = await team();
  await checkFailure(owner, f); await checkFailure(second, mine); await checkFailure(second, mine);
  const [a, b, c] = meko.turns.map((t) => t.conversation_id);
  assert.notEqual(a, b); assert.equal(b, c);
});

test('a failure that cannot be saved is counted and named in the answer, not thrown', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open(); await ledger.addFailure({ ...f, outcome: 'passed_on_rerun' });
  const { call } = meko; meko.call = async (tool, a) => { if (tool === 'memory_add') throw new Error('Cannot reach Meko'); return call(tool, a); };
  const results = [await checkFailure(ledger, mine)]; const unsaved = await save(ledger, [mine], new Map());
  assert.equal(unsaved, 1);
  assert.match(report({ results, unsaved, unread: [], red: ['unit'], answer: results[0] }), /Seen before[^]*1 failed test could not be saved in Meko[^]*What to do: Rerun this commit once/);
});

test('an answer is sent again when Meko does not know its new conversation yet', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open(); ledger.wait = 1; let misses = 2;
  const { call } = meko; meko.call = async (tool, a) => { if (tool === 'conversation_add_message' && misses-- > 0) throw new Error('Conversation x not found'); return call(tool, a); };
  assert.ok((await checkFailure(ledger, f)).conversation); assert.equal(meko.turns.length, 1);
});

test('an answer that cannot be saved is still given', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open(); await ledger.addFailure({ ...f, outcome: 'passed_on_rerun' });
  const { call } = meko; meko.call = async (tool, a) => { if (tool.startsWith('conversation_')) throw new Error('read_only_access'); return call(tool, a); };
  const r = await checkFailure(ledger, mine);
  assert.equal(r.verdict, 'seen_before'); assert.equal(r.conversation, undefined);
});

test("the owner's dashboard and checks use a teammate's records", async () => {
  const { meko, owner, second } = await team();
  const odd = { error: 'got 5, want 6\nRecord: {"kind":"cause"}' }; // a log can hold anything
  await second.addFailure({ ...f, ...odd }); await second.addOutcome({ ...f, ...odd }, 'passed_on_rerun');
  meko.as('mate').call('memory_add', { text: 'User asked about CI.', metadata: '{}', conversation_id: 'x' }); // Meko adds notes of its own
  const { failures } = await owner.all();
  assert.equal(failures.length, 1); assert.equal(failures[0].outcome, 'passed_on_rerun'); assert.doesNotMatch(JSON.stringify(failures), /example\.com/);
  assert.equal((await checkFailure(owner, { ...mine, ...odd })).verdict, 'seen_before');
});

test('a teammate proposes a cause, the owner approves it, and the agent that is still running gets it within a minute', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  const { owner, second } = await team();
  await agent(second, 'codex', ['record_cause', found]);
  const [p] = await owner.proposals();
  assert.equal(p.by, 'codex');
  assert.doesNotMatch((await agent(second, 'codex', ['check_failure', asked]))[0], /clock/);
  await owner.review(p, true); t.mock.timers.tick(60_000); // nobody restarts the teammate's agent
  assert.equal((await owner.proposals()).length, 0);
  assert.match((await agent(second, 'codex', ['check_failure', asked]))[0], /Known cause: It reads the clock twice/);
});

const part = '--- FAIL: TestA (0.1s)\n    a_test.go:4: got 5, want 6 ✓';
const other = { ...f, branch: 'jane/three', sha: 'cccccccccc', run: 3, at: '2026-12-09T00:00:00Z' };
const ask = async (ledger, failure) => report({ results: [await checkFailure(ledger, failure)], unread: [], red: ['unit'], answer: null });

test('the failed part of a log is saved as a file, and the next agent can read it', async () => {
  const ledger = await new Ledger(fakeMeko()).open();
  await ledger.addFailure({ ...f, excerpt: part });
  const hash = (await ask(ledger, mine)).match(/Log part saved when one failed this way on 2026-12-01: ([0-9a-f]{64})/)[1];
  assert.equal(await ledger.readLog(hash), part);
  await assert.rejects(ledger.readLog('../../etc'), /64-character id/);
});

test('a failure and its answer survive when the log part cannot be saved', async () => {
  const meko = fakeMeko(); const call = meko.call;
  meko.call = async (tool, a) => { if (tool === 'artifact_put') throw new Error('storage is full'); return call(tool, a); };
  const ledger = await new Ledger(meko).open();
  await ledger.addFailure({ ...f, excerpt: part });
  const text = await ask(ledger, mine);
  assert.match(text, /never proven flaky/);
  assert.doesNotMatch(text, /Log part saved/);
});

test('a log part that is saved later joins its failure', async () => {
  const ledger = await new Ledger(fakeMeko()).open();
  await ledger.addFailure(f);
  assert.doesNotMatch(await ask(ledger, mine), /Log part saved/);
  const hash = await ledger.addLog({ ...f, excerpt: part });
  assert.match(await ask(ledger, mine), new RegExp(hash));
  assert.equal((await ledger.all()).failures[0].log, hash);
});

test('a log part is offered only when it is earlier and no cause is known', async () => {
  const ledger = await new Ledger(fakeMeko()).open();
  await ledger.addFailure({ ...f, excerpt: part });
  await ledger.addFailure({ ...other, excerpt: `${part} later` });
  assert.equal((await ask(ledger, mine)).match(/Log part saved/g).length, 1, 'the failure of 9 December had not happened yet');
  await ledger.addCause({ ...f, text: 'It reads the clock twice.' });
  assert.doesNotMatch(await ask(ledger, mine), /Log part saved/);
});

test('the log text itself never travels with an answer or into a record', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open();
  await ledger.addFailure({ ...f, excerpt: 'MARKER' });
  const r = await checkFailure(ledger, { ...mine, excerpt: 'MARKER' });
  assert.doesNotMatch(JSON.stringify([r, meko.rows, meko.turns, await ledger.all()]), /MARKER|excerpt/);
});

test('a log part whose record cannot be saved costs nothing but the log part', async () => {
  const meko = fakeMeko(); const ledger = await new Ledger(meko).open(); await ledger.addFailure(f);
  const call = meko.call;
  meko.call = async (tool, a) => { if (tool === 'memory_add') throw new Error('too many requests'); return call(tool, a); };
  assert.equal(await ledger.addLog({ ...f, excerpt: part }), undefined);
  assert.equal(ledger.lostLogs, 1);
  assert.match(await ask(ledger, mine), /never proven flaky/);
});

test('the newest saved logs are listed first, one for each commit', () => {
  const e = (sha, day, log) => ({ sha, at: `2026-12-${day}`, branch: `b${day}`, log });
  const text = report({ results: [{ title: 't', reason: '', failure: f, earlier: [e('a', '09', 'L9'), e('b', '08', 'L8'), e('c', '07'), e('d', '06', 'L6'), e('a', '05', 'L5')] }], unread: [], red: ['x'], answer: null });
  assert.deepEqual(text.match(/L\d/g), ['L9', 'L8', 'L6']);
});

test('a status job is named, and does not hide the answer', () => {
  const answer = { advice: 'Rerun this commit once.' };
  const text = report({ results: [], unread: [], status: ['CI gate'], red: ['unit', 'CI gate'], answer });
  assert.match(text, /Red only because another job failed: CI gate/);
  assert.match(text, /What to do: Rerun this commit once/);
});

test('a status job is excused only when every other job is accounted for', () => {
  const j = (name, conclusion, from, to) => ({ name, conclusion, started_at: `2026-12-01T10:0${from}:00Z`, completed_at: `2026-12-01T10:0${to}:00Z` });
  const unit = j('unit', 'failure', 1, 3); const gate = j('CI gate', 'failure', 4, 5);
  assert.deepEqual(explained([gate], [unit, j('docs', 'skipped', 1, 1), gate]), ['CI gate']);
  assert.deepEqual(explained([gate], [unit, j('e2e', 'cancelled', 1, 3), gate]), []);
  assert.deepEqual(explained([gate], [unit, j('e2e', 'timed_out', 1, 3), gate]), []);
  assert.deepEqual(explained([gate], [unit, gate], 101), []); // GitHub lists 100 jobs at a time
  assert.deepEqual(explained([gate], [j('late', 'failure', 4, 6), gate]), []);
});

test('reading everything asks in other words when Meko leaves out records that are far from the question', async () => {
  const ledger = await new Ledger(fakeMeko({ cloud: false })).open();
  await ledger.addFailure(f); await ledger.addFailure({ ...f, test: 'TestOdd' });
  assert.deepEqual((await ledger.all()).failures.map((r) => r.test).sort(), [f.test, 'TestOdd'].sort());
});

test('a failure that came back more than 100 times is found completely', async () => {
  for (const cloud of [true, false]) {
    const ledger = await new Ledger(fakeMeko({ cloud })).open();
    for (let i = 0; i < 130; i++) await ledger.addFailure({ ...f, run: 1000 + i, outcome: i === 129 ? 'passed_on_rerun' : 'none' });
    const { failures } = await ledger.find(f);
    assert.equal(failures.length, 130); assert.ok(failures.some((r) => r.outcome === 'passed_on_rerun'));
  }
});

test('a rerun that failed first and passed later is saved with both facts, also for a record that knew only one', async () => {
  const ledger = await new Ledger(fakeMeko()).open(); const read = async () => (await ledger.all()).failures.map((r) => [r.outcome, r.firstRerun]);
  await ledger.addFailure(f); const red = { ...f, outcome: 'none', firstRerun: 'failed', firstRerunAt: '2026-12-01T02:00:00Z' };
  assert.equal((await remember(ledger, [red])).proven, 1); assert.deepEqual(await read(), [['none', 'failed']]);
  assert.equal((await remember(ledger, [{ ...red, outcome: 'passed_on_rerun', rerunAt: '2026-12-01T03:00:00Z' }])).proven, 1); assert.deepEqual(await read(), [['passed_on_rerun', 'failed']]);
  assert.equal((await remember(ledger, [{ ...red, outcome: 'passed_on_rerun' }])).proven, 0);
});

test('the first rerun is the first time the job really ran again', () => {
  const j = (started_at, conclusion, completed_at) => [{ name: 'unit', started_at, conclusion, completed_at }];
  assert.deepEqual(firstRerunOf('unit', '1', [j('1', 'failure', '2'), j('3', 'failure', '4'), j('5', 'success', '6')]), { firstRerun: 'failed', firstRerunAt: '4' });
  assert.deepEqual(firstRerunOf('unit', '1', [j('3', 'cancelled', '4')]), {});
});

test('a zero byte in the test output does not stop the record from being saved', () => {
  const f = { repo: 'o/r', run: 1, job: 'go', test: 'TestA', branch: 'b', sha: 'a', at: '2026-11-05T10:00:00Z' };
  const r = toRecord({ ...f, error: 'got \0 but wanted one' });
  assert.equal(r.error, 'got  but wanted one'); assert.equal(r.key, toRecord({ ...f, error: r.error }).key);
});

/** A Meko account whose default datapack is missing. */
function bareAccount(packs, { create } = {}) {
  const calls = [];
  return { calls, async call(tool, a) {
    calls.push([tool, a]);
    if (tool === 'conversation_create') { if (!a.datapack_id) throw new Error('conversation_create: Pass datapack_id (UUID). Use datapack_search(query=...) to find it.'); return { id: 'c1' }; }
    if (!a.conversation_id) throw new Error(`${tool}: Pass conversation_id from the stored chat (conversation_create / add_message).`);
    if (tool === 'datapack_list') return { datapacks: packs };
    if (tool === 'datapack_create' && create) return { datapack_id: create };
    throw new Error('datapack_create: Could not create the datapack. Please try again.');
  } };
}

test('an account without a default datapack can use one that is shared with it, or a new one', async () => {
  const shared = await new Ledger(bareAccount([{ datapack_id: 'p7', datapack_name: 'team' }]), { name: 'team' }).open();
  assert.equal(shared.pack, 'p7'); assert.equal(shared.conversation, 'c1');
  assert.equal((await new Ledger(bareAccount([], { create: 'p8' })).open()).pack, 'p8');
});

test('when Meko cannot create the datapack, the message says what to do', async () => {
  await assert.rejects(new Ledger(bareAccount([{ datapack_id: 'p7', datapack_name: 'team' }])).open(), /could not create the datapack "ci-failures".*--pack NAME.*You have: team/);
  await assert.rejects(new Ledger(bareAccount([])).open(), /no datapack at all/);
});

test('any other error while opening is passed on, not hidden', async () => {
  const meko = { async call() { throw new Error('conversation_create: Invalid key'); } };
  await assert.rejects(new Ledger(meko).open(), /Invalid key/);
});

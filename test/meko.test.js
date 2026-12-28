import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Meko, LOCAL, CLOUD } from '../src/meko.js';

const broken = (error) => async () => { throw error; };

test('when Meko cannot be reached, the message says what to do', async () => {
  const off = broken(new TypeError('fetch failed'));
  await assert.rejects(new Meko({ url: LOCAL, token: 'secret', fetch: off }).connect(), /Run "meko start" first/);
  await assert.rejects(new Meko({ url: CLOUD, token: 'secret', fetch: off }).connect(), (e) => /mcp\.mekodata\.ai.*Check your connection/.test(e.message) && !e.message.includes('secret'));
});

test('a slow Meko is not reported as switched off', async () => {
  const slow = broken(new DOMException('timed out', 'TimeoutError'));
  await assert.rejects(new Meko({ url: LOCAL, token: 't', fetch: slow }).connect(), /did not answer initialize within 45 seconds/);
});

test('a read is sent again when the connection drops, a write never is', async () => {
  const sent = []; const drop = async (url, { body }) => {
    const { params } = JSON.parse(body); sent.push(params.name);
    if (sent.length < 3) throw new TypeError('fetch failed');
    return new Response(JSON.stringify({ result: { content: [{ type: 'text', text: '{"total":1}' }] } }));
  };
  const meko = new Meko({ url: CLOUD, token: 'k', fetch: drop }); meko.wait = 1;
  assert.equal((await meko.call('memory_get_all', {})).total, 1); assert.equal(sent.length, 3);
  sent.length = 0;
  await assert.rejects(meko.call('memory_add', {}), /Cannot reach Meko/); assert.equal(sent.length, 1);
});

test('when Meko says "too many requests", only a patient client waits and asks again', async () => {
  let sent = 0; const busy = async () => { const text = ++sent % 3 ? '{"error":"rate_limited","detail":"too many requests for this token; retry after 2s"}' : '{"total":1}'; return new Response(JSON.stringify({ result: { content: [{ type: 'text', text }] } })); };
  const meko = new Meko({ url: CLOUD, token: 'k', fetch: busy, patient: 3 }); meko.wait = 1;
  assert.equal((await meko.call('memory_get_all', {})).total, 1); assert.equal(sent, 3);
  await assert.rejects(new Meko({ url: CLOUD, token: 'k', fetch: busy }).call('memory_get_all', {}), /too many requests/); assert.equal(sent, 4);
});

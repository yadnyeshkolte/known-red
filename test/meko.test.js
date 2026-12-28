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

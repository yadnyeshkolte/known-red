import { test } from 'node:test';
import assert from 'node:assert/strict';
import { history, repeats } from '../eval/repeats.js';

const f = (branch, sha, day, more = {}) => ({ repo: 'o/r', test: 'a', error: 'got 1', branch, sha, at: `2026-12-0${day}T00:00:00Z`, ...more });
test('a repeat needs the same test and error, earlier, on another branch', () => {
  assert.deepEqual(repeats([f('one', 'a', 1), f('two', 'b', 2)]), { of: 2, before: 1 });
  assert.equal(repeats([f('one', 'a', 1), f('one', 'b', 2)]).before, 0); // same branch
  assert.equal(repeats([f('one', 'a', 1), f('two', 'b', 2, { error: 'other' })]).before, 0);
  assert.deepEqual(repeats([f('one', 'a', 1), f('one', 'a', 1), f('two', 'a', 2)]), { of: 1, before: 0 }); // one commit in several jobs counts once
  assert.equal(repeats([f('one', 'a', 1), f('two', 'b', 2)], 2 * 864e5).before, 0);
});
test('the published share comes out of the data in this repo', () => assert.deepEqual(repeats(history()), { of: 3826, before: 2009 }));

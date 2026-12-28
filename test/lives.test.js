import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { askAt, judged, lifeOf } from '../src/lives.js';
import { keyOf } from '../src/match.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const failures = read('../data/failures.json').map((f) => ({ ...f, key: keyOf(f) }));

test('the steps on the board give the same answer as the rules, on every day', () => {
  const until = Math.max(...failures.map((f) => Date.parse(f.at))) + 20 * 864e5; let asked = 0;
  for (const list of Map.groupBy(failures, (f) => f.key).values()) {
    const steps = lifeOf(list, until); const first = Math.min(...list.map((f) => Date.parse(f.at)));
    assert.equal(steps[0][0], first + 1000);
    for (let t = first + 5000; t <= until; t += 864e5 / 2) { asked++; assert.equal(steps.findLast(([from]) => from <= t)[1], askAt(list, t).verdict, `${list[0].test} at ${new Date(t).toISOString()}`); }
  }
  assert.ok(asked > 1000);
});

test('a case to judge comes from the history, with its own rerun hidden', () => {
  const cases = read('../eval/cases.json'); const found = judged(failures, cases);
  assert.equal(found.length, 37); // two of the 39 have no error text in their log, so nothing can match them
  assert.ok(found.every((c) => ['flaky', 'real'].includes(c.truth)));
  assert.equal(found.filter((c) => c.truth === 'real' && c.verdict === 'seen_before').length, 0);
  assert.deepEqual(judged([], cases), []);
  const pick = (list) => judged(list, cases).map((c) => c.key); assert.deepEqual(pick(failures.toReversed()), pick(failures)); // Meko returns the records in any order
});

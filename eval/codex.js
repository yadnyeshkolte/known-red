// Sums up the Codex test: 38 real failures, each decided once with Known Red and once without. One row per run in codex.json.
import { readFileSync } from 'node:fs';

const useful = (r) => r.truth === 'flaky' && ['seen_before', 'main_broken'].includes(r.answer);
const good = (r) => (r.nextStep === 'change_code') === (r.truth === 'real');
const sum = (list, f) => list.reduce((n, r) => n + f(r), 0);
const all = (r) => r.inputTokens + r.outputTokens;
const change = (a, b) => Math.round((a / b - 1) * 100);

/** Three rows: with a useful record, without one, and everything. Changes are in percent, with Known Red against without. */
export function sums(rows) {
  return [['useful', useful], ['other', (r) => !useful(r)], ['all', () => true]].map(([group, pick]) => {
    const a = rows.filter((r) => pick(r) && r.knownRed); const b = rows.filter((r) => pick(r) && !r.knownRed);
    const both = (f) => [sum(b, f), sum(a, f)]; // without, with
    const percent = (f) => change(sum(a, f), sum(b, f));
    return { group, failures: a.length, good: both(good), steps: both((r) => r.steps), tokens: percent(all), uncached: percent((r) => all(r) - r.cachedTokens), time: percent((r) => r.seconds) };
  });
}
if (process.argv[1] === new URL(import.meta.url).pathname) {
  console.table(sums(JSON.parse(readFileSync(new URL('./codex.json', import.meta.url)))).map((r) => ({ ...r, good: r.good.join(' -> '), steps: r.steps.join(' -> ') })));
}

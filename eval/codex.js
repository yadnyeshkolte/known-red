// Sums up the Codex test: 38 real failures, each decided once with Known Red and once without. One row per run in codex.json.
import { readFileSync } from 'node:fs';

const rows = JSON.parse(readFileSync(new URL('./codex.json', import.meta.url)));
const useful = (r) => r.truth === 'flaky' && ['seen_before', 'main_broken'].includes(r.answer);
const good = (r) => (r.nextStep === 'change_code') === (r.truth === 'real');
const sum = (list, f) => list.reduce((n, r) => n + f(r), 0);
const change = (a, b) => `${a > b ? '+' : ''}${Math.round((a / b - 1) * 100)}%`;
for (const [name, pick] of [['Flaky, with a useful record', useful], ['All others', (r) => !useful(r)], ['All', () => true]]) {
  const mine = rows.filter(pick); const a = mine.filter((r) => r.knownRed); const b = mine.filter((r) => !r.knownRed);
  const all = (r) => r.inputTokens + r.outputTokens;
  console.log(`\n${name}: ${a.length} failures`);
  console.log(`  good next step  ${sum(b, good)} without, ${sum(a, good)} with`);
  console.log(`  steps           ${sum(b, (r) => r.steps)} without, ${sum(a, (r) => r.steps)} with`);
  console.log(`  tokens          ${change(sum(a, all), sum(b, all))} (without cached input ${change(sum(a, (r) => all(r) - r.cachedTokens), sum(b, (r) => all(r) - r.cachedTokens))})`);
  console.log(`  time            ${change(sum(a, (r) => r.seconds), sum(b, (r) => r.seconds))}`);
}

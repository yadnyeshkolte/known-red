// How often had a failure already happened on another branch? A failure is one test on one commit. The same means same repo, test and error, on another commit.
// Needs no key: it reads the failed tests in data/history.jsonl (four public projects, 1 November to 28 December 2026).
import { readFileSync } from 'node:fs';
import { keyOf } from '../src/match.js';

const DAY = 864e5;
/** @param wait how much earlier the other one must be, in milliseconds */
export function repeats(failures, wait = 0) {
  const first = new Map();
  for (const f of failures) { const id = `${keyOf(f)} ${f.sha}`; const old = first.get(id); if (!old || f.at < old.at) first.set(id, f); }
  const all = [...first.values()];
  const again = [...Map.groupBy(all, keyOf).values()].flatMap((same) => same.filter((f) => same.some((o) => o.branch !== f.branch && o.at < f.at && Date.parse(f.at) - Date.parse(o.at) >= wait)));
  return { of: all.length, before: again.length };
}
export const history = () => readFileSync(new URL('../data/history.jsonl', import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

if (import.meta.main ?? process.argv[1] === new URL(import.meta.url).pathname) {
  const list = history(); const any = repeats(list); const day = repeats(list, DAY); const part = (r) => `${r.before} of ${r.of} (${Math.round((r.before / r.of) * 100)}%)`;
  console.log(`Failures that had already happened on another branch: ${part(any)}\nAt least a day earlier: ${part(day)}`);
  for (const [repo, l] of Map.groupBy(list, (f) => f.repo)) console.log(`  ${repo}: ${part(repeats(l))}`);
}

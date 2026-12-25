// Replays real CI failures in time order. Each case sees only failures that started before it.
// "flaky": GitHub shows the same commit red and then green on a rerun. "real": checked by hand, fixed by changing the code or the test.
import { readFileSync } from 'node:fs';
import { decide, worst } from '../src/match.js';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
export function replay(failures, cases) {
  return cases.map((c) => {
    const mine = failures.filter((f) => f.repo === c.repo && f.run === c.run && f.job === c.job);
    if (!mine.length) throw new Error(`No failure record for case ${c.repo} run ${c.run}, job ${c.job}.`);
    // the known outcome of this run is hidden from its own check
    return { ...c, test: mine[0].test, verdict: worst(mine.map((f) => decide({ ...f, attempt: 1 }, failures))).verdict };
  });
}
if (process.argv[1] === new URL(import.meta.url).pathname) {
  const out = replay(read('../data/failures.json'), read('./cases.json'));
  for (const truth of ['flaky', 'real']) {
    const g = out.filter((c) => c.truth === truth);
    console.log(`\n${truth} failures: ${g.length}`);
    for (const [k, v] of Object.entries(Object.groupBy(g, (c) => c.verdict)).sort((a, b) => b[1].length - a[1].length)) console.log(`  ${k.padEnd(14)} ${v.length}`);
  }
  const bad = out.filter((c) => c.truth === 'real' && c.verdict === 'seen_before');
  console.log(`\nReal failures wrongly called "seen before": ${bad.length}`);
}

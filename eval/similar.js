// An idea that we dropped: when there is no earlier record, name another version of the same test that failed with the same error on another branch.
// The rule and its marks were written down before the first run. Needs no key: it replays December from data/jobs.jsonl and data/history.jsonl.
import { readFileSync } from 'node:fs';
import { decide, keyOf, normalise } from '../src/match.js';

const DAY = 864e5;
const lines = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const idOf = (x) => `${x.repo} ${x.run} ${x.job}`;

/** What the versions of one test have in common: a Go test without its last part, or a JavaScript test without its last word. Null when a name has no versions. */
export function familyOf(test) {
  if (/^Test\w*\/.+/.test(test)) return test.replace(/\/[^/]*$/, '/');
  const i = test.lastIndexOf(' > ') + 3; if (i < 3) return null;
  const words = test.slice(i).trim().split(/\s+/);
  return words.length >= 4 ? `${test.slice(0, i)}${words.slice(0, -1).join(' ')} ` : null;
}

export function similar(jobs = lines('../data/jobs.jsonl'), all = lines('../data/history.jsonl')) {
  const failures = all.filter((f) => normalise(f.error)); const job = new Map(jobs.map((j) => [idOf(j), j]));
  const family = (f) => { const name = familyOf(f.test); return name && `${f.repo}\n${name}\n${normalise(f.error)}`; };
  const byKey = Map.groupBy(failures, keyOf); const byFamily = Map.groupBy(failures, family);
  const ask = (f) => {
    const { end } = job.get(idOf(f)); const known = (m) => job.get(idOf(m))?.end <= end && m.run !== f.run; const same = byKey.get(keyOf(f));
    if (decide({ ...f, attempt: 1 }, same.filter(known)).verdict !== 'no_record') return null;
    const others = family(f) ? byFamily.get(family(f)) : [];
    const hint = others.some((m) => known(m) && m.test !== f.test && m.branch !== f.branch && m.sha !== f.sha && Date.parse(f.at) - Date.parse(m.at) <= 30 * DAY);
    const later = same.some((m) => m.branch !== f.branch && m.sha !== f.sha && m.at > f.at && Date.parse(m.at) - Date.parse(f.at) <= 14 * DAY);
    return { hint, notTheirs: f.outcome === 'passed_on_rerun' || later };
  };
  // One count for each branch, family and error, so that one broken branch cannot fill the result.
  const groups = new Map();
  for (const f of failures.filter((x) => x.at >= '2026-12-01' && job.has(idOf(x)) && !job.get(idOf(x)).looked)) {
    const r = ask(f); if (!r) continue;
    const id = `${f.repo}|${f.branch}|${family(f) ?? f.test + normalise(f.error)}`; const old = groups.get(id);
    groups.set(id, { hint: r.hint || Boolean(old?.hint), notTheirs: r.notTheirs || Boolean(old?.notTheirs) });
  }
  const count = (list) => ({ of: list.length, notTheirs: list.filter((g) => g.notTheirs).length }); const list = [...groups.values()];
  const real = new Set(JSON.parse(readFileSync(new URL('cases.json', import.meta.url))).filter((c) => c.truth === 'real').map(idOf));
  return { hinted: count(list.filter((g) => g.hint)), plain: count(list.filter((g) => !g.hint)), real: { of: real.size, hinted: new Set(failures.filter((f) => real.has(idOf(f)) && ask(f)?.hint).map(idOf)).size } };
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const { hinted, plain, real } = similar(); const pct = (a, b) => `${Math.round((a / b) * 100)}% (${a} of ${b})`; const none = hinted.of + plain.of;
  console.log(`"No earlier record" with a hint: ${(hinted.of / none * 100).toFixed(1)}% (${hinted.of} of ${none}). Needed: 5%.`);
  console.log(`Turned out not to be the author's, with a hint: ${pct(hinted.notTheirs, hinted.of)}. Needed: 70%. Without a hint: ${pct(plain.notTheirs, plain.of)}. Needed: 20 points less.`);
  console.log(`Known real failures that got a hint: ${real.hinted} of ${real.of}. Needed: 0.`);
}

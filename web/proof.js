// Does it work? The marks we set, what December showed, and what the tests do not show.
import { day, h, num, percent, plural, shape, SHORT } from './ui.js';

/** What the December test had to reach, and what it reached. Used on the first page and on the result page. */
function marksOf({ marks, fresh, real }) { // met: true, false, or undefined when there was too little to decide
  const { seen_before: seen, no_record: none } = fresh.answers;
  const share = (a, b) => Math.round((a / b) * 100); const gap = share(seen.first, seen.rerun) - share(none.first, none.rerun);
  const track = (value, need) => h('div', { class: 'track-line', 'aria-hidden': 'true' }, h('i', { style: { width: `${value}%` } }), need !== undefined && h('b', { style: { left: `${need}%` } }));
  const line = (met, title, value, small, bar) => h('li', { 'data-met': String(met) }, h('p', { class: 'mark-title' }, title), h('p', { class: 'mark-value' }, h('strong', {}, value), h('span', {}, small)), bar, h('p', { class: 'mark-met' }, met === undefined ? 'Too few to tell' : met ? 'Reached' : 'Missed'));
  return h('ul', { class: 'marks' },
    line(share(seen.first, seen.rerun) >= marks.first && gap >= marks.better, 'Told “Seen before”, and the first rerun passed', percent(seen.first, seen.rerun), `${seen.first} of ${seen.rerun} jobs. Needed: ${marks.first}%, and ${marks.better} points more than “No earlier record”, which had ${percent(none.first, none.rerun)}.`, track(share(seen.first, seen.rerun), marks.first)),
    line(share(fresh.coverage.known, fresh.coverage.of) >= marks.coverage, 'Went red, then green, and Known Red already knew it', percent(fresh.coverage.known, fresh.coverage.of), `${fresh.coverage.known} of ${fresh.coverage.of} jobs. Needed: ${marks.coverage}%.`, track(share(fresh.coverage.known, fresh.coverage.of), marks.coverage)),
    line(real.wrong === 0, 'Real failures wrongly called “Seen before”', `${real.wrong} of ${real.of}`, `Needed: none. We knew these ${real.of} from an earlier test and asked them again, so they are not new. It is a small number.`),
    line(undefined, 'An outside server did not answer, and a rerun passed', `${fresh.connection.ever} of ${fresh.connection.rerun}`, `Needed: ${marks.connection}%. Four jobs are too few to say.`));
}

const more = (n) => (n === 0 ? 'the same' : `${Math.abs(n)}% ${n > 0 ? 'more' : 'less'}`);
/** How many of the marks were clearly missed. */
export function marksMissed({ marks, fresh, real }) {
  const { seen_before: seen, no_record: none } = fresh.answers; const share = (a, b) => Math.round((a / b) * 100); const first = share(seen.first, seen.rerun);
  return [first >= marks.first && first - share(none.first, none.rerun) >= marks.better, share(fresh.coverage.known, fresh.coverage.of) >= marks.coverage, real.wrong === 0].filter((met) => !met).length;
}

export function proof(data) {
  const part = (truth) => data.test.filter((t) => t.truth === truth);
  const flaky = part('flaky'); const real = part('real');
  const n = (l, v) => l.filter((t) => t.verdict === v).length;
  const bar = (title, list) => {
    const parts = ['seen_before', 'main_broken', 'seen_unproven', 'no_record'].map((v) => [v, n(list, v)]).filter(([, c]) => c);
    return h('div', {}, h('h4', {}, title), h('div', { class: 'bar', role: 'img', 'aria-label': parts.map(([v, c]) => `${SHORT[v]}: ${c}`).join(', ') }, parts.map(([v, c]) => h('i', { 'data-verdict': v, style: { flex: c }, 'data-tip': `${SHORT[v]}: ${c} of ${list.length}` }, shape(v)))),
      h('div', { class: 'parts' }, parts.map(([v, c]) => h('span', { class: 'sign', 'data-verdict': v }, shape(v), `${SHORT[v]}: ${c}`))));
  };
  const wrong = n(real, 'seen_before'); const { december: dec, blind } = data; const seen = dec?.fresh.answers.seen_before; const none = dec?.fresh.answers.no_record;
  const limits = h('h3', { tabindex: '-1' }, 'What these tests do not show');
  return h('div', { class: 'sheet' }, h('h2', { tabindex: '-1' }, 'Known Red missed two of its four marks'),
    dec && [h('p', { class: 'lead' }, `We replayed every red job of four public projects in December, in time order. ${num.format(dec.fresh.jobs)} of them we had never looked at, and the results below count only those, unless they say otherwise. The marks were written down before any of those logs was read.`),
      marksOf(dec),
      h('section', { class: 'block' }, h('h3', {}, 'What that taught us'),
        h('p', {}, `“Seen before” finds the failures that come back most, and those also fail their reruns more often. Of the ${seen.rerun - seen.first} jobs that were red again, ${seen.ever - seen.first} still passed later on the same commit. Known Red used to say “red again means it is yours”. That was wrong. Now it says that it proves nothing, and it shows how often the first rerun passed.`),
        h('p', {}, `Nearly every job that people rerun passes in the end: ${seen.ever} of ${seen.rerun} with “Seen before”, ${none.ever} of ${none.rerun} with “No earlier record”. People rerun what already looks flaky to them, so this test can hardly tell the two answers apart.`))],
    blind && h('section', { class: 'block' }, h('h3', {}, 'A test that is still running'),
      h('p', {}, `A job on GitHub answers new red checks of these projects before anybody reruns them, and saves each answer in public. So far: ${plural(blind.answers, 'answer')} since ${day.format(new Date(blind.since))}, ${blind.scored ? `${plural(blind.scored, 'job')} rerun` : 'and none of those jobs has been rerun yet, so there is no score'}. The result comes on 10 January, whatever it is. `, h('a', { href: 'https://github.com/yadnyeshkolte/known-red/blob/main/docs/LIVE.md', target: '_blank', rel: 'noreferrer' }, 'Read the rules'))),
    h('section', { class: 'block' }, h('h3', {}, `An earlier, smaller test: ${n(flaky, 'seen_before')} of ${flaky.length} flaky failures recognised, ${wrong} of ${real.length} real ones excused`),
      h('p', {}, 'These failures were picked and checked by hand. Each one could only see failures that started before it.')),
    h('p', {}, h('button', { class: 'link', type: 'button', onclick: () => { limits.focus({ preventScroll: true }); limits.scrollIntoView({ block: 'start' }); } }, 'Read what these tests do not show')),
    h('section', { class: 'block bars' }, bar(`${flaky.length} flaky failures: GitHub shows the same commit red, then green on a rerun`, flaky), bar(`${real.length} real failures: fixed by changing the code or the test`, real)),
    h('section', { class: 'block' }, h('h3', {}, 'Does it save an agent work? With a useful record, yes. Without one, it adds work.'),
      h('p', { class: 'quiet' }, 'Codex (gpt-6.3-astra) chose the next step for 38 of these failures, once from scratch and once with Known Red. A useful record means a rerun that passed, or main broken the same way.'),
      h('div', { class: 'scroll' }, h('table', { class: 'agents' }, h('thead', {}, h('tr', {}, ['Failures', 'Good next steps', 'Steps taken', 'Tokens', 'Time'].map((t, i) => h('th', { scope: 'col', class: i ? 'n' : '' }, t)))),
        h('tbody', {}, data.agents.map((r) => h('tr', {}, h('th', { scope: 'row' }, { useful: `${r.failures} with a useful record`, other: `${r.failures} without one`, all: `All ${r.failures}` }[r.group]),
          [`${r.good[0]} to ${r.good[1]}`, `${r.steps[0]} to ${r.steps[1]}`, more(r.tokens), more(r.time)].map((t) => h('td', { class: 'n' }, t))))))),
      h('p', { class: 'quiet' }, 'In each pair, the first number is from scratch and the second is with Known Red. Most tokens were cached, which makes them cheaper: without the cached part it is ', `${more(data.agents[0].uncached)} with a useful record and ${more(data.agents[1].uncached)} without. One model, one run per case, and only the decision was timed. The test ran before log parts were saved.`)),
    h('section', { class: 'block' }, limits, h('ul', { class: 'limits' },
      dec && h('li', {}, `December: ${num.format(dec.fresh.answers['not readable'].jobs)} of ${num.format(dec.fresh.jobs)} red jobs had a log without a failed test that Known Red can read, such as a build or lint error. It says nothing about those.`),
      dec && h('li', {}, 'December: only jobs that somebody chose to rerun can be scored.'),
      h('li', {}, 'The smaller test: the flaky cases were chosen because the same test had failed on another branch before. Many flaky failures have no earlier record, and Known Red cannot help with those.'),
      h('li', {}, `${real.length} real failures is a small number. They were labelled by reading each fix, with no second reviewer. Only ${real.length - n(real, 'no_record')} had failed the same way on another branch before, so the risky case is barely tested.`),
      h('li', {}, 'The smaller test was not blind. The log reader was corrected while looking at these same failures, which moved the result from 15 to 16.'),
      h('li', {}, 'The replay treats a rerun result as known from the moment its run started. In real use it is known a little later.'),
      h('li', {}, 'Matching is exact on purpose. An earlier, looser version recognised more flaky failures but also excused a real one, so it was dropped.'))));
}


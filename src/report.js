// The text an agent receives. No Node imports: the dashboard shows this same text in the browser.
export function report(r) {
  const out = [];
  // Without a known cause, the logs of the newest earlier failures are the best place to look for one. One for each commit.
  const saved = (x) => (x.earlier ?? []).filter((e, i, all) => e.log && all.findIndex((o) => o.log && o.sha === e.sha) === i).slice(0, 3);
  for (const x of r.results) {
    out.push(`${x.title}: ${x.failure.test}`, `  ${x.failure.error || 'No error text found.'}`, `  ${x.reason}`);
    if (x.jobs?.length > 1) out.push(`  Failed in ${x.jobs.length} jobs of this run.`);
    if (x.cause) out.push(`  Known cause: ${x.cause.text}${x.cause.pr ? ` (${x.cause.pr})` : ''}${x.cause.by ? ` Found by ${x.cause.by}, approved by a person.` : ''}`);
    else for (const e of saved(x)) out.push(`  Log part saved when ${e.branch} failed this way on ${e.at.slice(0, 10)}: ${e.log}`);
  }
  if (r.status?.length) out.push(`Red only because another job failed: ${r.status.join(', ')}.`);
  if (r.unread.length) out.push(`No failed test found in the log of: ${r.unread.join(', ')}. Read it yourself.`);
  if (r.notChecked) out.push(`${r.notChecked} more failed tests were not checked. This many at once is usually a real break.`);
  if (r.unsaved) out.push(`${r.unsaved} failed test${r.unsaved > 1 ? 's' : ''} could not be saved in Meko, so the next agent will not see ${r.unsaved > 1 ? 'them' : 'it'}.`);
  const green = r.attempt > 1 ? `Nothing failed in attempt ${r.attempt} of this run. To check an earlier one, put /attempts/1 at the end of the link.` : 'Nothing failed in this run.';
  out.push('', r.red.length ? `What to do: ${r.answer ? r.answer.advice : 'Not every failure could be checked. Treat this run as yours.'}` : green);
  return out.join('\n');
}

/** The same answer for the summary page of a GitHub Actions run. It holds text from logs, so it stays inside a code block that the text cannot close. */
export function summary(r) {
  const passed = r.outcomes.filter((o) => o.outcome === 'passed_on_rerun').length; const again = r.outcomes.filter((o) => o.outcome === 'failed_again').length; const other = r.outcomes.length - passed - again;
  const lines = [`## Known Red: ${r.red.length ? (r.answer ? r.answer.title : 'Treat this run as yours') : passed ? 'The rerun passed' : 'Nothing failed'}`];
  if (passed) lines.push(`${passed} failed test${passed > 1 ? 's' : ''} passed on a rerun of the same commit. That is now proof for the next branch.`);
  if (again) lines.push(`${again} test${again > 1 ? 's' : ''} failed again on the same commit.`);
  if (other) lines.push(`${other} job${other > 1 ? 's were' : ' was'} red again, but not because of the same test.`);
  if (r.started) lines.push('It ran the failed jobs once more. If they are red again, that proves nothing either way: read the log.');
  if (r.red.length) {
    const text = report(r); const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((m) => m.length + 1)));
    lines.push(`${fence}text\n${text}\n${fence}`);
  }
  return `${lines.join('\n\n')}\n`;
}

const OUTCOME_TEXT = {
  passed_on_rerun: 'A rerun of the same commit passed.',
  failed_again: 'A rerun of the same commit failed again.',
  none: 'No rerun recorded.',
};
/** What the reruns did to one job, in a sentence. */
export const outcomeText = ({ outcome, firstRerun }) => (firstRerun !== 'failed' ? OUTCOME_TEXT[outcome] : outcome === 'none' ? 'The first rerun of this job was red again.' : `${OUTCOME_TEXT[outcome]} The first rerun was red again.`);
/** The text of a failure's memory in Meko. The dashboard shows it as it is stored. */
export const recordText = (r) => `CI failure ${r.key}. ${r.repo} test ${r.test} failed with: ${r.error.slice(0, 200)}. Branch ${r.branch}, commit ${r.sha.slice(0, 9)}, ${r.at.slice(0, 10)}. ${outcomeText(r)}`;

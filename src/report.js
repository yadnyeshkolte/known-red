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

#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { keyOf } from './match.js';
import { settings, Meko } from './meko.js';
import { Ledger, pool, toRecord } from './ledger.js';
import { checkRun, recordRerun, learn, follow } from './check.js';
import { report, summary } from './report.js';
import { saveNote, replayGaps, openGaps } from './notes.js';
import * as sql from './sql.js';
import { SavedCopy } from './saved.js';
import { readTarget } from './github.js';

const HELP = `known-red: was this CI failure already red somewhere else?

  known-red check <run link>            check a failed GitHub Actions run and save the reasoning
                                        (--file data/history.jsonl tries it without a Meko account: four public projects, saves nothing)
  known-red rerun <run link>            after a rerun, record whether it passed
  known-red follow <run link>           what the GitHub Action runs: check a failed run, or save what its rerun did
                                        (--rerun also runs the failed jobs once more after "Seen before")
  known-red learn <owner/repo>          read a repo's recent failures (--days 14, --max 60)
  known-red review                      approve or reject the causes that agents have found
  known-red log <id>                    print the saved log part of an earlier failure
  known-red next                        repeated failures without a known cause, counted in Postgres (--file reads a .jsonl file instead of Meko)
  known-red gaps                        searches that found no fix note, or only part of one (Meko Cloud only)
  known-red cause <file.json>           save causes that a person has already checked
  known-red import <file.json>          load failures saved earlier
  known-red serve                       open the dashboard on this computer (--port 4310)
  known-red build                       write a read-only copy of the dashboard to dist/
  known-red mcp                         run as an MCP server for a coding agent

  --local   use Meko on this computer instead of Meko Cloud
  --pack    datapack name (default: ci-failures)`;

const { values: opt, positionals: [command, target, extra] } = parseArgs({
  allowPositionals: true,
  options: {
    local: { type: 'boolean', default: false }, pack: { type: 'string', default: 'ci-failures' }, help: { type: 'boolean', short: 'h' }, rerun: { type: 'boolean', default: false },
    port: { type: 'string', default: '4310' }, days: { type: 'string', default: '14' }, max: { type: 'string', default: '60' }, file: { type: 'string' },
  },
});

const env = new URL('../.env', import.meta.url);
if (existsSync(env)) process.loadEnvFile(env);
const say = (...a) => console.error(...a);
const plain = (s) => String(s).replace(/[\x00-\x1f\x7f-\x9f]+/g, ' '); // text from logs must not control the terminal
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));

async function open() {
  const s = settings({ local: opt.local });
  const ledger = await new Ledger(await new Meko({ ...s, patient: ['build', 'serve', 'follow', 'learn', 'import', 'cause', 'review', 'next'].includes(process.argv[2]) ? 5 : 0 }).connect(), { name: opt.pack }).open();
  ledger.engine = s.isLocal ? 'Meko on this computer' : 'Meko Cloud';
  return ledger;
}

const commands = {
  async check() {
    if (!opt.file) return console.log(report(await checkRun(await open(), target, extra)));
    const copy = new SavedCopy(opt.file); copy.mustKnow(readTarget(target, extra).repo);
    console.log(`${report(await checkRun(copy, target, extra, { trace: false }))}\n\n${copy.note}`);
  },
  async rerun() {
    const r = await recordRerun(await open(), target, extra);
    if (!r.length) console.log('No finished rerun with a clear result for this run.');
    for (const x of r) console.log(`${{ passed_on_rerun: 'Passed on the rerun', failed_again: 'Red again' }[x.outcome] ?? 'Red again, but not because of this test'}: ${x.test}${x.saved ? '' : ' (already recorded)'}`);
  },
  async follow() {
    const text = summary(await follow(await open(), target, { rerun: opt.rerun }));
    console.log(text.split('\n').map(plain).join('\n'));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
  },
  async log() { console.log((await (await open()).readLog(target)).split('\n').map(plain).join('\n')); },
  async learn() {
    const ledger = await open(); const r = await learn(ledger, target, { days: +opt.days, max: +opt.max });
    console.log(`Read ${r.runs} runs, saved ${r.added} new failures and ${r.proven} new rerun results. ${r.unreadable} runs had no readable log.`);
    if (ledger.lostLogs) console.log(`${ledger.lostLogs} log parts could not be saved. The failures themselves were.`);
  },
  async cause() {
    const ledger = await open(); const id = (c) => `${c.key ?? keyOf(c)} ${c.pr ?? c.text}`;
    const have = new Set((await ledger.all()).causes.map(id));
    const fresh = json(target).filter((c) => !have.has(id(c)));
    await pool(fresh, 4, (c) => ledger.addCause(c));
    const ready = await pool(json(target), 3, (c) => saveNote(ledger, c));
    console.log(`Saved ${fresh.length} causes and shared them. ${ready.filter(Boolean).length} of ${ready.length} fix notes can be searched.`);
  },
  async review() {
    if (!process.stdin.isTTY) throw new Error('Approving needs a person at a terminal.');
    console.log('Reading the shared memory. With thousands of records this can take a few minutes.');
    const ledger = await open(); const list = await ledger.proposals();
    if (!list.length) return console.log('Nothing is waiting for approval.');
    const ask = createInterface({ input: process.stdin, output: process.stdout });
    try {
      for (const p of list) {
        console.log(`\n${p.repo}  ${plain(p.test)}\n  Error: ${plain(p.error)}\n  Cause: ${plain(p.text)}\n  Fix:   ${p.pr ?? 'no pull request given'}\n  Found by ${p.by ?? 'an unnamed agent'} on ${p.at.slice(0, 10)}${p.replaces ? `. This replaces ${p.replaces} earlier wording${p.replaces > 1 ? 's' : ''} by the same agent` : ''}`);
        const a = (await ask.question('Share this with every agent? yes, no, or Enter to decide later: ')).trim().toLowerCase();
        if (a !== 'yes' && a !== 'no') continue;
        if (a === 'no') { await ledger.review(p, false); console.log('Rejected. No agent will see it.'); continue; }
        // The note goes first. If anything fails here, the proposal stays in the list and the next "review" can finish it.
        console.log('Saving the fix note...');
        const ready = await saveNote(ledger, p);
        await ledger.review(p, true);
        console.log('Approved and shared with every agent.');
        if (!ready) { console.log('Meko is still indexing the fix note, so earlier weak searches were not run again.'); continue; }
        for (const g of await replayGaps(ledger, p)) console.log(`Meko ran an earlier weak search again. Match before: ${g.before}, now: ${g.after}.`);
      }
    } finally { ask.close(); }
  },
  async next() {
    if (!sql.ready()) await sql.psql(''); // says what is missing before the slow read
    const { failures, causes } = opt.file ? { failures: readFileSync(opt.file, 'utf8').trim().split('\n').map((l) => toRecord(JSON.parse(l))), causes: sql.savedCauses(opt.file) } : await (await open()).all();
    await sql.load(failures, causes); console.log(sql.nextText(await sql.ask(sql.NEXT)).split('\n').map(plain).join('\n'));
  },
  async gaps() {
    const list = await openGaps(await open());
    if (!list.length) console.log('No open weak searches in the last 30 days.');
    for (const g of list) console.log(`${g.times}x  ${g.band === 'mid' ? 'partly answered' : 'found little '}  ${plain(g.query)}`);
  },
  async import() {
    const ledger = await open(); const have = new Set((await ledger.all()).failures.map((f) => f.rid));
    const fresh = json(target).filter((f) => !have.has(toRecord(f).rid)); let n = 0;
    await pool(fresh, 8, async (f) => { if (await ledger.addFailure(f)) n++; });
    console.log(`Saved ${n} failures. ${fresh.length - n} had no error text and were skipped.`);
  },
  async serve() { const { serve } = await import('./server.js'); serve(await open(), +opt.port); },
  async build() { const { build } = await import('./server.js'); console.log(await build(await open())); },
  async mcp() { const { mcp } = await import('./mcp.js'); await mcp(open, report); },
};

const needsTarget = new Set(['check', 'rerun', 'follow', 'learn', 'cause', 'import', 'log']);
if (opt.help || !command) console.log(HELP);
else if (!Object.hasOwn(commands, command) || (needsTarget.has(command) && !target)) { say(HELP); process.exitCode = 2; }
else await commands[command]().catch((e) => { say(e.message); process.exitCode = 1; });

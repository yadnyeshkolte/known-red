#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { existsSync, readFileSync } from 'node:fs';
import { keyOf } from './match.js';
import { settings, Meko } from './meko.js';
import { Ledger, pool, toRecord } from './ledger.js';
import { checkRun, recordRerun, learn } from './check.js';

const HELP = `known-red: was this CI failure already red somewhere else?

  known-red check <run link>            check a failed GitHub Actions run and save the reasoning
  known-red rerun <run link>            after a rerun, record whether it passed
  known-red learn <owner/repo>          read a repo's recent failures (--days 14, --max 60)
  known-red cause <file.json>           save known causes and their fixes
  known-red import <file.json>          load failures saved earlier
  known-red serve                       open the dashboard on this computer (--port 4310)
  known-red build                       write a read-only copy of the dashboard to dist/
  known-red mcp                         run as an MCP server for a coding agent

  --local   use Meko on this computer instead of Meko Cloud
  --pack    datapack name (default: ci-failures)`;

const { values: opt, positionals: [command, target, extra] } = parseArgs({
  allowPositionals: true,
  options: {
    local: { type: 'boolean', default: false }, pack: { type: 'string', default: 'ci-failures' }, help: { type: 'boolean', short: 'h' },
    port: { type: 'string', default: '4310' }, days: { type: 'string', default: '14' }, max: { type: 'string', default: '60' },
  },
});

const env = new URL('../.env', import.meta.url);
if (existsSync(env)) process.loadEnvFile(env);
const say = (...a) => console.error(...a);
const json = (path) => JSON.parse(readFileSync(path, 'utf8'));

export function report(r) {
  const out = [];
  for (const x of r.results) {
    out.push(`${x.title}: ${x.failure.test}`, `  ${x.failure.error || 'No error text found.'}`, `  ${x.reason}`);
    if (x.jobs?.length > 1) out.push(`  Failed in ${x.jobs.length} jobs of this run.`);
    if (x.cause) out.push(`  Known cause: ${x.cause.text}${x.cause.pr ? ` (${x.cause.pr})` : ''}`);
  }
  if (r.unread.length) out.push(`No failed test found in the log of: ${r.unread.join(', ')}. Read it yourself.`);
  if (r.notChecked) out.push(`${r.notChecked} more failed tests were not checked. This many at once is usually a real break.`);
  out.push('', r.red.length ? `What to do: ${r.answer ? r.answer.advice : 'Not every failure could be checked. Treat this run as yours.'}` : 'Nothing failed in this run.');
  return out.join('\n');
}

async function open() {
  const s = settings({ local: opt.local });
  const ledger = await new Ledger(await new Meko(s).connect(), { name: opt.pack }).open();
  ledger.engine = s.isLocal ? 'Meko on this computer' : 'Meko Cloud';
  return ledger;
}

const commands = {
  async check() { console.log(report(await checkRun(await open(), target, extra))); },
  async rerun() {
    const r = await recordRerun(await open(), target, extra);
    if (!r.length) console.log('No finished rerun with a clear result for this run.');
    for (const x of r) console.log(`${x.outcome === 'passed_on_rerun' ? 'Passed on the rerun' : 'Red again'}: ${x.test}${x.saved ? '' : ' (already recorded)'}`);
  },
  async learn() {
    const r = await learn(await open(), target, { days: +opt.days, max: +opt.max });
    console.log(`Read ${r.runs} runs, saved ${r.added} new failures and ${r.proven} new rerun results. ${r.unreadable} runs had no readable log.`);
  },
  async cause() {
    const ledger = await open(); const id = (c) => `${c.key ?? keyOf(c)} ${c.pr ?? c.text}`;
    const have = new Set((await ledger.all()).causes.map(id));
    const fresh = json(target).filter((c) => !have.has(id(c)));
    await pool(fresh, 4, (c) => ledger.addCause(c));
    console.log(`Saved ${fresh.length} causes and shared them.`);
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

const needsTarget = new Set(['check', 'rerun', 'learn', 'cause', 'import']);
if (opt.help || !command) console.log(HELP);
else if (!Object.hasOwn(commands, command) || (needsTarget.has(command) && !target)) { say(HELP); process.exitCode = 2; }
else await commands[command]().catch((e) => { say(e.message); process.exitCode = 1; });

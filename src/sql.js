// Counts over the whole history, in Postgres. Meko stays the memory: these tables are a copy that can be dropped and filled again at any time.
// No answer to an agent's red check depends on them. Runs `psql`, so there is no driver to install. The login comes from PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { keyOf } from './match.js';

const FAILURE = ['rid', 'key', 'repo', 'test', 'error', 'branch', 'sha', 'run', 'job', 'at', 'outcome'];
const CAUSE = ['key', 'text', 'by', 'at'];
/** Text from logs is only ever sent as COPY data, never as SQL. */
const cell = (v) => (v === undefined || v === null ? '\\N' : String(v).replaceAll('\0', '').replace(/[\\\t\n\r]/g, (c) => ({ '\\': '\\\\', '\t': '\\t', '\n': '\\n', '\r': '\\r' }[c])));
export const copyRows = (rows, names) => rows.map((r) => `${names.map((n) => cell(r[n])).join('\t')}\n`).join('');

const TABLES = `
create schema if not exists known_red;
create table if not exists known_red.failures (rid text primary key, key text not null, repo text not null, test text not null, error text, branch text not null, sha text not null, run text, job text, at timestamptz not null, outcome text not null);
create table if not exists known_red.causes (key text not null, text text not null, by text, at timestamptz);
create index if not exists failures_key_at on known_red.failures (key, at);`;

/** Everything in one transaction, so a reader never sees half a copy. */
export const loadScript = (failures, causes) => `begin;${TABLES}
truncate known_red.failures, known_red.causes;
copy known_red.failures (${FAILURE}) from stdin;
${copyRows(failures, FAILURE)}\\.
copy known_red.causes (${CAUSE}) from stdin;
${copyRows(causes, CAUSE)}\\.
commit;
analyze known_red.failures;
`;

/** One failure is one test on one commit, however many jobs it broke. Repeats without a cause come first when they hit the most branches lately. */
export const NEXT = `with once as (
  select distinct on (key, sha) key, repo, test, error, branch, sha, at
  from known_red.failures order by key, sha, at
), newest as (select max(at) as at from once)
select o.key, o.repo, o.test, (array_agg(o.error order by o.at desc))[1] as error,
  count(distinct o.branch)::int as branches,
  count(distinct o.branch) filter (where o.at > n.at - interval '14 days')::int as lately,
  count(*)::int as commits, min(o.at) as first, max(o.at) as last,
  (select count(*) from known_red.failures f where f.key = o.key and f.outcome = 'passed_on_rerun')::int as passed
from once o cross join newest n
where not exists (select 1 from known_red.causes c where c.key = o.key)
group by o.key, o.repo, o.test, n.at
having count(distinct o.branch) > 1 and count(distinct o.branch) filter (where o.at > n.at - interval '14 days') > 0
order by lately desc, branches desc, o.key
limit 10`;

/** The same question as eval/repeats.js, asked in SQL. */
export const REPEATS = `with once as (
  select distinct on (key, sha) key, branch, at from known_red.failures order by key, sha, at
)
select count(*)::int as of, count(*) filter (where exists (
  select 1 from once b where b.key = a.key and b.branch <> a.branch and b.at < a.at))::int as before
from once a`;

export const ready = (env = process.env) => Boolean(env.PGHOST || env.PGSERVICE);

export const engine = (env = process.env) => (/yugabyte/i.test(env.PGHOST ?? '') ? 'YugabyteDB AMP' : 'a Postgres database');

/** @returns {Promise<string>} what psql printed */
export function psql(script, { run = spawn, env = process.env } = {}) {
  if (!ready(env)) throw new Error('No Postgres is set. Put PGHOST, PGUSER, PGPASSWORD and PGDATABASE in .env. Everything else works without it.');
  return new Promise((done, fail) => {
    const p = run('psql', ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-f', '-'], { env: { ...env, PGCONNECT_TIMEOUT: '6', PGCLIENTENCODING: 'UTF8', PGOPTIONS: '-c client_min_messages=warning' } });
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { err += d; }); p.stdin.on('error', () => {}); // psql may stop before it has read everything
    p.on('error', (e) => fail(e.code === 'ENOENT' ? new Error('psql is not installed. It comes with PostgreSQL.') : e));
    p.on('close', (code) => (code ? fail(new Error(`Postgres: ${err.trim().split('\n')[0] || `psql stopped with code ${code}`}`)) : done(out)));
    p.stdin.end(script);
  });
}

/** A history file brings its causes along in a causes.json beside it, so the list leaves those failures out too. */
export function savedCauses(file) {
  const path = join(dirname(file), 'causes.json');
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')).map((c) => ({ ...c, key: keyOf(c), at: c.merged ?? c.at })) : [];
}

export const load = (failures, causes, opts) => psql(loadScript(failures, causes), opts);
export async function ask(sql, opts) { return JSON.parse(await psql(`select coalesce(json_agg(t), '[]') from (${sql}) t;\n`, opts)); }

/** The list a person or an agent reads. */
export function nextText(rows) {
  if (!rows.length) return 'Every failure that came back in the last 14 days already has a cause.';
  return ['Repeated failures that nobody has explained yet, most branches in the last 14 days first:', ...rows.map((r, i) => `${i + 1}. ${r.repo}  ${r.test}\n   ${r.error}\n   ${r.lately} branches in the last 14 days, ${r.branches} in all since ${r.first.slice(0, 10)}. ${r.passed ? `${r.passed} ${r.passed === 1 ? 'job' : 'jobs'} passed on a rerun.` : 'No rerun has passed.'}`)].join('\n');
}

import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { follow } from '../src/check.js';
import { branchOf } from '../src/github.js';
import { summary } from '../src/report.js';

const f = { repo: 'o/r', test: 'TestA', error: 'got 5, want 6', job: 'unit', excerpt: 'log' };
const earlier = { ...f, rid: 'x', branch: 'one', sha: 'aaaaaaaaaa', run: 1, at: '2026-12-01T00:00:00Z', outcome: 'passed_on_rerun' };
const fail = { ...f, branch: 'two', sha: 'bbbbbbbbbb', run: 2, at: '2026-12-05T00:00:00Z' };
const memory = (records) => ({ saved: [], async find() { return { failures: records, causes: [] }; }, async trace() {}, async addFailure(x) { this.saved.push(x); return true; }, async addOutcome(x, outcome) { this.saved.push({ ...x, outcome }); }, async addLog() {} });
const hub = (attempt, failures, outcomes = []) => ({
  reruns: [], async readRun() { return { run: { run_attempt: attempt, html_url: 'u', head_branch: 'two' }, jobs: [{ name: 'unit', conclusion: failures.length ? 'failure' : 'success' }], failures: failures.map((x) => ({ ...x, attempt })), status: [] }; },
  async readRerun() { return outcomes; }, async startRerun(repo, id) { this.reruns.push(`${repo} ${id}`); },
});
const link = (n) => `https://github.com/o/r/actions/runs/2/attempts/${n}`;

test('follow: a first failure is answered, saved, and rerun only when that was asked for', async () => {
  const ledger = memory([earlier]); const quiet = hub(1, [fail]);
  const r = await follow(ledger, link(1), { github: quiet });
  assert.equal(r.answer.verdict, 'seen_before'); assert.equal(ledger.saved.length, 1); assert.deepEqual(quiet.reruns, []);
  const eager = hub(1, [fail]); assert.equal((await follow(memory([earlier]), link(1), { rerun: true, github: eager })).started, true); assert.deepEqual(eager.reruns, ['o/r 2']);
});

test('follow: it never reruns without proof, and never reruns a rerun', async () => {
  const unknown = hub(1, [fail]); await follow(memory([]), link(1), { rerun: true, github: unknown }); assert.deepEqual(unknown.reruns, []);
  const again = hub(2, [fail], [{ ...fail, outcome: 'failed_again' }]); const r = await follow(memory([earlier]), link(2), { rerun: true, github: again });
  assert.deepEqual(again.reruns, []); assert.equal(r.answer.verdict, 'failed_again');
});

test('follow: a rerun that passed is saved as proof', async () => {
  const ledger = memory([]); const r = await follow(ledger, link(2), { github: hub(2, [], [{ ...fail, outcome: 'passed_on_rerun' }]) });
  assert.equal(ledger.saved[0].outcome, 'passed_on_rerun'); assert.match(summary(r), /The rerun passed/); assert.match(summary(r), /proof for the next branch/);
});

test('summary: text from a log cannot leave its code block', async () => {
  const r = await follow(memory([earlier]), link(1), { github: hub(1, [{ ...fail, test: 'T```\n# hello' }]) });
  const [open] = summary(r).match(/^`{3,}(?=text$)/m); assert.equal(open.length, 4); assert.equal(summary(r).trimEnd().endsWith(open), true);
});

test('a fork whose branch is called main is not the project\'s main', () => {
  const run = (head_branch, full_name) => ({ head_branch, head_repository: { full_name } });
  assert.equal(branchOf('o/r', run('main', 'O/R')), 'main'); assert.equal(branchOf('o/r', run('main', 'jane/r')), 'main of a fork');
  assert.equal(branchOf('o/r', run('fix/x', 'jane/r')), 'fix/x'); assert.equal(branchOf('o/r', { head_branch: 'main', head_repository: null }), 'main');
});

test('the action passes everything through the environment, so a branch name can never become a command', () => {
  const yml = readFileSync(new URL('../action.yml', import.meta.url), 'utf8');
  for (const line of yml.split('\n').filter((l) => l.includes('${{'))) assert.match(line, /^\s+[A-Z_]+: \$\{\{ [\w.|' -]+ \}\}$/);
});

test('GitHub can read action.yml and the workflows: no plain value holds a colon followed by a space', () => {
  // One such colon in a description made the whole Action unreadable for GitHub.
  const files = ['action.yml', ...readdirSync(new URL('../.github/workflows/', import.meta.url)).map((f) => `.github/workflows/${f}`)];
  for (const file of files) for (const [i, line] of readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n').entries()) {
    const value = line.match(/^\s*(?:- )?[\w-]+: +(?!['"{[|>#])(.*)$/)?.[1].replace(/ #.*/, '');
    assert.ok(!/: /.test(value ?? ''), `${file}, line ${i + 1}: ${line.trim()}`);
  }
});

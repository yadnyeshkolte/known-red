import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SavedCopy } from '../src/saved.js';
import { checkRun } from '../src/check.js';
import { report } from '../src/report.js';

const old = { repo: 'o/r', test: 'TestA', error: 'got 5, want 6', branch: 'one', sha: 'aaaaaaaaaa', run: 1, job: 'unit', at: '2026-12-01T00:00:00Z', outcome: 'passed_on_rerun', rerunAt: '2026-12-01T01:00:00Z' };
const now = { ...old, branch: 'two', sha: 'bbbbbbbbbb', run: 2, at: '2026-12-05T00:00:00Z', outcome: 'none' };
const folder = mkdtempSync(join(tmpdir(), 'known-red-')); const path = join(folder, 'history.jsonl'); writeFileSync(path, `${JSON.stringify(old)}\n`);
const github = (failures) => ({ readRun: async () => ({ run: { run_attempt: 1, html_url: 'x', head_branch: 'two' }, jobs: [{ name: 'unit', conclusion: 'failure' }], failures, status: [] }) });
const link = 'https://github.com/o/r/actions/runs/2';

test('a check against a saved copy gives the normal answer and saves nothing', async () => {
  writeFileSync(join(folder, 'causes.json'), JSON.stringify([{ repo: 'o/r', test: 'TestA', error: 'got 5, want 6', text: 'It reads the clock twice.' }]));
  const copy = new SavedCopy(path); const r = await checkRun(copy, link, undefined, { trace: false }, github([now]));
  assert.equal(r.answer.verdict, 'seen_before'); assert.equal(r.unsaved, 0);
  assert.match(report(r), /Known cause: It reads the clock twice/);
  assert.match(copy.note, /2026-12-01.*Meko was not used, and nothing was saved/); assert.equal(copy.failures.length, 1);
});

test('another error is no match, and a red job that cannot be read still counts as yours', async () => {
  const copy = new SavedCopy(path);
  assert.equal((await checkRun(copy, link, undefined, { trace: false }, github([{ ...now, error: 'connection refused' }]))).answer.verdict, 'no_record');
  assert.match(report(await checkRun(copy, link, undefined, { trace: false }, github([]))), /Treat this run as yours/);
});

test('a project that the copy does not know gets no answer at all', () => {
  const copy = new SavedCopy(path); copy.mustKnow('O/R');
  assert.throws(() => copy.mustKnow('my/project'), /no failures of my\/project.*It has o\/r.*connect Meko/);
  assert.throws(() => new SavedCopy(join(folder, 'missing.jsonl')), /There is no file/);
});

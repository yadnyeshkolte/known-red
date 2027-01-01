// The rules. No network, no Node APIs: the dashboard runs this same file in the browser.

const MAIN = new Set(['main', 'master']);
const RANDOM_ID = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|(?<![\w.])(?=[a-f]*\d)(?=\d*[a-f])[0-9a-f]{12,}\b/gi; // a UUID, or a container id or commit: letters and digits, so taking out only the digits would leave a random rest
const COMMON_PREFIX = /^(fix|fixes|bugfix|hotfix|feat|feature|chore|docs|test|tests|refactor|perf|renovate|dependabot|release|ci|build|style|revert|backport)$/i;

/**
 * Error text without the parts that change on every run: random ids, numbers, addresses, temp and home paths.
 * A bare source location ("querier_test.go:4885:") is not an error, so it normalises to nothing.
 * Logs are cut at a fixed length, so only the first words count: a longer port number must not move the cut.
 */
export function normalise(error) {
  return String(error ?? '')
    .replace(/[\w./\\-]+\.(?:go|[cm]?[jt]sx?|py|rs|java|rb):\d+(?::\d+)?:?/g, ' ')
    .replace(RANDOM_ID, ' ')
    .replace(/0x[0-9a-f]+|\d+|[a-z]:\\\S+|\/(?:tmp|private|var|users|home)\/\S+/gi, ' ')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, ' ')
    .trim()
    .split(' ').slice(0, 24).join(' ');
}

/** Short id for "this test, failing this way, in this repo". Null when there is no error text to compare. */
export function keyOf({ repo, test, error }) {
  const e = normalise(error);
  if (!repo || !test || !e) return null;
  let h = 0xcbf29ce484222325n;
  for (const b of new TextEncoder().encode(`${repo.toLowerCase()}\n${test}\n${e}`)) {
    h = ((h ^ BigInt(b)) * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return 'kr' + h.toString(16).padStart(16, '0');
}

/** Drops a personal first part ("someone/topic" becomes "topic") and keeps usual ones such as "fix/". */
export function cleanBranch(branch) {
  const [first, ...rest] = String(branch ?? '').split('/');
  return rest.length && !COMMON_PREFIX.test(first) ? rest.join('/') : String(branch ?? '');
}

export const isMain = (branch) => MAIN.has(branch);

/** Same repo, same test, same normalised error. The key alone is never trusted. */
export function sameFailure(a, b) {
  const e = normalise(a.error);
  return Boolean(e) && a.repo.toLowerCase() === b.repo.toLowerCase() && a.test === b.test && e === normalise(b.error);
}

export const VERDICTS = {
  seen_before: {
    title: 'Seen before on another branch',
    advice: 'Rerun this commit once. If it is red again, that proves nothing either way: read the log.',
  },
  main_broken: {
    title: 'Main is failing the same way',
    advice: 'Check main before you change your code. Once main is fixed, update your branch and run again.',
  },
  seen_unproven: {
    title: 'Seen on other branches, never proven flaky',
    advice: 'No rerun of the same commit has ever passed, so this could be a real break. Read the log and your change before you rerun.',
  },
  failed_again: {
    title: 'Red again after a rerun',
    advice: 'Red again proves nothing either way. Do not keep rerunning: read the log and your change.',
  },
  no_record: {
    title: 'No earlier record',
    advice: 'This proves nothing either way. Judge it from the log and your change.',
  },
};
// The same verdicts for a commit on main, where the earlier failures are on main too.
const ON_MAIN = {
  seen_before: { title: 'Seen before on main' },
  main_broken: {
    title: 'Main was already failing this way',
    advice: 'Look at the first failing commit before you change what this commit did. It still has to be fixed.',
  },
  seen_unproven: { title: 'Seen before on main, never proven flaky' },
};
// The same verdicts when no test failed, because the job could not reach an outside server (see connectionErrors in parse.js).
export const isConnection = (test) => /^Connection to \S+$/.test(test);
const ON_CONNECTION = {
  main_broken: { title: 'Main cannot reach this server either', advice: 'The server is outside this repo. Wait until it answers, then rerun once. If it is red again, read the log.' },
  seen_unproven: { title: 'Seen on other branches, no rerun has passed yet', advice: 'Check that the address in your change is right. If you did not touch it, wait and rerun once.' },
};
// The same verdicts when every test passed and only the cleanup after them failed (see cleanupErrors in parse.js).
export const isCleanup = (test) => test === 'Cleanup after the tests passed';
const ON_CLEANUP = {
  main_broken: { title: 'The same cleanup fails on main too' },
  seen_unproven: { title: 'The same cleanup failed on other branches, no rerun has passed yet', advice: 'Check whether your change touches how this job starts or stops things. If it does not, rerun once. If it is red again, read the log.' },
};
// From the answer that explains least to the one that explains most. A run is only as excusable as its worst test.
const ORDER = ['failed_again', 'no_record', 'seen_unproven', 'main_broken', 'seen_before'];

/** The memory as it was at one moment: later failures are gone, and a rerun that had not finished has no result yet. For replaying history. */
export const asOf = (records, time) => records.filter((r) => r.at <= time).map((r) => {
  const noPass = r.rerunAt > time; const noFirst = r.firstRerun && (r.firstRerunAt ?? r.rerunAt) > time;
  return noPass || noFirst ? { ...r, ...(noPass && { outcome: 'none' }), ...(noFirst && { firstRerun: undefined }) } : r;
});

/** How the first rerun of each job went, as far as it is known. A test that needs three tries looks the same as a safe one if only passes are counted. */
export function firstReruns(records) {
  const known = records.filter((r) => r.firstRerun);
  return { of: known.length, passed: known.filter((r) => r.firstRerun === 'passed').length };
}
const firstText = ({ of, passed }) => (of > 1 && of === passed ? ` All ${of} jobs that were rerun passed the first time.` : of > 1 ? ` Of ${of} jobs that were rerun, ${passed} passed the first time.` : of && !passed ? ' The first rerun was red again.' : '');

/**
 * @param failure {repo,test,error,branch,sha,at,attempt}
 * @param records earlier failures, each {repo,test,error,branch,sha,at,outcome}
 */
export function decide(failure, records) {
  const all = records.filter((r) => sameFailure(failure, r));
  const before = all.filter((r) => r.at < failure.at && r.sha !== failure.sha).sort((a, b) => (a.at < b.at ? 1 : -1));
  const elsewhere = before.filter((r) => r.branch !== failure.branch);
  // An earlier failure on the same branch may be the author's own break. On main it is not: it was there before this commit.
  const onMain = !elsewhere.length && isMain(failure.branch);
  const earlier = onMain ? before : elsewhere;
  const outside = isConnection(failure.test); const cleanup = isCleanup(failure.test);
  const what = outside ? 'this connection problem' : cleanup ? 'this cleanup problem' : 'this test and this error';
  const again = outside ? 'The same connection failed the same way' : cleanup ? 'The tests passed, and the same cleanup failed' : 'The same test failed with the same error';
  const first = firstReruns(earlier);
  const branches = new Set(earlier.map((r) => r.branch)).size;
  const commits = new Set(earlier.map((r) => r.sha)).size;
  const where = onMain ? `${commits} earlier ${commits === 1 ? 'commit' : 'commits'} on main` : `${branches} other ${branches === 1 ? 'branch' : 'branches'}`;
  const done = (verdict, reason) => ({ verdict, reason, first, ...VERDICTS[verdict], ...(onMain && ON_MAIN[verdict]), ...(outside && ON_CONNECTION[verdict]), ...(cleanup && ON_CLEANUP[verdict]), earlier, ignored: records.length - all.length });

  if ((failure.attempt ?? 1) > 1) return done('failed_again', `This is attempt ${failure.attempt} on the same commit and the test still fails.${earlier.length ? ` It also failed this way on ${where}.${firstText(first)}` : ''}`);
  if (!normalise(failure.error)) return done('no_record', 'The log has no error text for this test, so it cannot be matched exactly.');
  if (!earlier.length) return done('no_record', `No other branch${onMain ? ' and no earlier commit on main' : ''} has failed with ${what}.`);

  const proofs = earlier.filter((r) => r.outcome === 'passed_on_rerun');
  const lastProof = proofs[0]?.at ?? '';
  const recent = Date.parse(failure.at) - 7 * 864e5; // a break on main that is older than a week has most likely been fixed
  const mainSince = new Set(earlier.filter((r) => isMain(r.branch) && Date.parse(r.at) >= recent && r.outcome !== 'passed_on_rerun' && r.at > lastProof).map((r) => r.sha));
  if (mainSince.size >= 2 && onMain) {
    const start = earlier.filter((r) => r.at > lastProof).reduce((a, r) => (Date.parse(a.at) - Date.parse(r.at) <= 7 * 864e5 ? r : a)); // back in time, until a week without this failure
    const since = new Set(earlier.filter((r) => r.at >= start.at).map((r) => r.sha)).size;
    return done('main_broken', `${since} earlier commits on main failed with ${what}. The first one on record is ${start.sha.slice(0, 7)}, on ${start.at.slice(0, 10)}. No later rerun has passed.`);
  }
  if (mainSince.size >= 2) return done('main_broken', `${mainSince.size} commits on main failed with ${what} in the last 7 days, and no later rerun has passed.`);

  if (proofs.length) {
    return done('seen_before', `${again} on ${where}. ${proofs.length === 1 ? 'Once' : `${proofs.length} times`}, a rerun of the same commit passed.${firstText(first)}`);
  }
  return done('seen_unproven', `${again} on ${where}, but no rerun of the same commit has passed.`);
}

/** One answer for a whole job or run. */
export function worst(decisions) {
  if (!decisions.length) return null;
  return decisions.reduce((a, b) => (ORDER.indexOf(b.verdict) < ORDER.indexOf(a.verdict) ? b : a));
}

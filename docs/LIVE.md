# Live test

Known Red answers red checks of four public projects before anybody reruns them. Later it looks at what the rerun did and scores itself. Nothing is posted to those projects.

These rules were written on 28 December 2026, before the first answer.

- **Projects:** vitejs/vite, prometheus/prometheus, containerd/containerd and yugabyte/meko.
- **What gets an answer:** every red job of a failed run that is still on its first attempt, also when the answer is "No earlier record" or the log cannot be read. Without those there is nothing to compare with.
- **When an answer counts:** only if it was saved before the rerun of that job finished. Others are listed as late and are not scored.
- **What it can see:** `data/failures.json`, the failures it has met since this test started, and their rerun results once a pass of this script has seen them.
- **Score:** of the jobs that were told "Seen before" and were rerun, how many passed. The same number for "No earlier record" is shown next to it. We hope for at least 85%, and at least 10 points more than "No earlier record".
- **What it cannot show:** only jobs that the maintainers chose to rerun can be scored, and they mostly rerun what they already think is flaky.
- Lines are only added, never changed. Each answer keeps the version of the code that gave it. The result is published on 10 January 2027, whatever it is.

## Changed on 28 December 2026, 13:50 UTC

43 answers were saved by then and none of those jobs had been rerun, so nothing had been scored.

- **More memory.** With only the 303 published failures it had never said "Seen before". From now on it also reads `data/history.jsonl`: 6,411 failed tests from the four projects between 1 November and 28 December. Answers that could use it carry `history`, and the two groups are reported separately.
- **A second score.** We replayed December and saw that nearly everything people rerun passes in the end, whatever we said, so the first score hardly separates the answers. The second one is: of **all** jobs that got an answer, how many later passed on the same commit, in any attempt. It is shown for "Seen before" and "No earlier record", next to how many were rerun at all, because people choose what they rerun. We hope that share is at least one and a half times as high for "Seen before". The first score stays as it was.
- **Later attempts are read too.** A job that is red again and passes on a third attempt counts as flaky in the second score, never as a passed first rerun.
- Older answers are checked less often, to stay within GitHub's limit for requests.

## Changed on 28 December 2026, 14:30 UTC

Still 43 answers and no rerun, so nothing had been scored. The wording of the advice changed ("red again proves nothing either way"), and an answer now says how often the first rerun passed. The rules that choose the answer did not change.

## Changed on 29 December 2026, 05:18 UTC

One change in the log reader. When a whole Node test file crashes, Node prints only "test failed". That no longer counts as an error text, so two different crashes can never look the same. None of the 6,411 failed tests in the history has that text. The rules that choose the answer did not change.

## Changed on 1 January 2027

**Three projects are left.** Since 31 December GitHub answers "not found" for yugabyte/meko, so its new runs cannot be read. Its earlier answers stay.

**One more kind of failure can be read.** 156 of the first 347 answers were "not readable". About half of those jobs run no tests, and others stopped while installing or building. But 23 of them were the same thing: in containerd, every test passed and then deleting the temp folder failed ("Device or resource busy"). 21 of these, on 18 branches, are one single failure. From now on that is read as "Cleanup after the tests passed" and follows the same rules as a failed test. None of the 6,411 failures in the history changed, and the old answers stay as they were. Since nothing older is in its memory, the first new one will still get "No earlier record".

## How it runs

A GitHub job is set to run every 30 minutes (every 15 until the afternoon of 29 December). GitHub's timer started it only twice in the first day, so until 29 December we started the same job by hand in between. Since then each run starts the next one after a wait, until 10 January. A longer wait means that more reruns finish before we have answered. Those do not count for or against us. It saves the answers on the [`live` branch](https://github.com/yadnyeshkolte/known-red/tree/live). To run it yourself: `node eval/live.js add <folder>` saves new answers, `node eval/live.js score <folder>` reads the reruns and prints the score.

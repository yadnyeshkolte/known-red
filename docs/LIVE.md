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

A scheduled GitHub job runs it every 15 minutes and saves the answers on the [`live` branch](https://github.com/yadnyeshkolte/known-red/tree/live). To run it yourself: `node eval/live.js add <folder>` saves new answers, `node eval/live.js score <folder>` reads the reruns and prints the score.

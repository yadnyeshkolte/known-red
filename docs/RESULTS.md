# Test results

Everything we measured, including the three tests that missed the rules we set for them. The short version is in the [README](../README.md#does-it-work).

## December: two of four marks missed

We wrote down four marks and froze the rules. Then we replayed every red job of four public projects (yugabyte/meko, vitejs/vite, prometheus/prometheus, containerd/containerd) in time order. November filled the memory and December was the question. An answer could only see what had finished before that job finished.

Runs that we had already looked at while building are counted apart, so the 2,651 are the ones that count. You can print this table without a key: `node eval/december.js`.

| Mark | Needed | 2,651 jobs we had never looked at | All 2,993 jobs |
|---|---|---|---|
| Told "Seen before", and the first rerun passed | 85% | **Missed:** 75% (100 of 134) | 75% (117 of 156) |
| The same for "No earlier record", for comparison | 10 points lower | **Missed:** 86% (64 of 74), so 11 points higher | 89% (78 of 88) |
| Went red, then green, and Known Red already knew it | 45% | **Missed:** 42% (128 of 305) | 42% (150 of 357) |
| Real failures wrongly called "Seen before" | 0 | None of the 12 is new, see below | **Reached:** 0 of 12 |
| An outside server did not answer, and a rerun passed | 90% | Too few to tell: 4 of 4 | the same 4 |

The first two rows are one mark. No rule was changed afterwards to pass.

**What we learned after the result.** These are explanations, not a new score.

- Of the 34 "Seen before" jobs that were red again, 25 passed later on the same commit. So "red again means it is yours", which Known Red used to say, was wrong. It now says that red again proves nothing, and it shows how often the first rerun passed.
- "Seen before" finds the failures that come back most, and those also fail their reruns more often. One containerd test passed 22 of its 39 first reruns.
- Nearly every job that people rerun passes in the end: 125 of 134 with "Seen before" and 72 of 74 with "No earlier record". People rerun what already looks flaky to them, so this test can hardly tell the two answers apart.
- 9 "Seen before" jobs never passed. 8 of them had failed the same way on 4 to 25 other branches, and one on a single other branch. We found no sign of a real break that was excused.

**What this does not show.**

- 974 of the 2,651 jobs had a log without a failed test that Known Red can read, such as a build or lint error.
- Only jobs that somebody chose to rerun can be scored: 134 of the 421 with "Seen before".
- The 12 real failures are the same 12 as in the smaller test below, asked again with the whole history. We had seen them while building, so that mark is much weaker than the others. Some are from November.
- The 9 server failures that nobody reran were read by hand. All were real problems outside the project.
- `eval/december.js` gives one of the 2,651 jobs a different answer than the first run did (421 "Seen before" instead of 422). The first run also remembered jobs with more than 25 failed tests, which Known Red never saves. No mark changes.

## How often a failure is a repeat

Of the 3,826 failures from 1 November to 28 December, **2,009 (53%) had already happened on another branch**: same project, same test, same error, another commit. For 1,822 of them (48%), the earlier one was at least a day old. Print it without a key: `node eval/repeats.js`.

A repeat is not the same as a flaky test. Known Red says "Seen before" only when a rerun has proved it, so many of these get "Not proven flaky" or "Main is broken". A few tests that fail very often weigh a lot: without the 10 commonest failures the share is 40%.

## A smaller replay, checked by hand

`npm run eval` replays real failures in time order. Each one only sees failures that started before it.

| | Seen before | Main is broken | Not proven flaky | No earlier record |
|---|---|---|---|---|
| 27 flaky failures (same commit went red, then green) | **16** | 2 | 4 | 5 |
| 12 real failures (fixed by a code or test change) | **0** | 1 | 1 | 10 |

What this does not show:

- The 27 flaky cases were chosen because the same test had failed on another branch before. Of all 50 proven flaky jobs in the data, 16 get "seen before" and 27 have no earlier record at all.
- 12 real failures is a small number. They were labelled by reading each fix, with no second reviewer. Only 2 had failed the same way on another branch before, so the risky case is barely tested.
- This is not a blind test. The log reader was corrected while looking at these same failures, which moved the result from 15 to 16.
- The replay treats a rerun result as known from the moment its run started. In real use it is known a little later.
- We have not measured whether agents using this version write fewer wrong fixes.
- A fix note starts with the failure's own test name and error, so finding it again for the same failure is expected. Whether notes help with a different failure is not measured.

### Whole runs

The replay above asks about one failed job. The `check` command looks at every red job in the run, and one job it cannot explain makes the whole run yours. We checked the same 39 cases that way on 27 December and found a mistake: Meko, containerd and Prometheus have a job that runs nothing and only repeats that another job failed. Known Red counted it as an unexplained failure. It now recognises such a job.

| Whole run | Seen before | Main is broken | Not proven flaky | No earlier record | Not every job explained: yours |
|---|---|---|---|---|---|
| 27 flaky, before the fix | 7 | 0 | 3 | 2 | 15 |
| 27 flaky, after | **15** | 2 | 4 | 5 | 1 |
| 12 real, before the fix | 0 | 0 | 0 | 1 | 11 |
| 12 real, after | **0** | 0 | 0 | 6 | 6 |

The agent tests below used the answer for one failed job, so they are not changed by this.

## Does it help an agent?

Partly. We asked Claude Sonnet 5.6 for its next step on the same 39 failures, twice without Known Red and twice with the exact text it returns. For a flaky failure, a good next step is to rerun or to look at main. For a real one, it is not.

| Rerun or check main, both runs together | Without | With Known Red |
|---|---|---|
| 18 flaky failures where it answers "seen before" or "main is broken" | 29 of 36 | **36 of 36** |
| 9 flaky failures where it has no proof | 14 of 18 | **10 of 18** |
| 11 real failures (lower is better) | 1 of 22 | **0 of 22** |

**By the rule we set before the run, this is a fail:** the tool was not allowed to make agents worse on the failures it cannot help with, and it did. The drop came from "No earlier record", which said "Treat it as yours". Agents read missing history as a sign that the failure was real.

One real failure was left out before the run, because main itself was broken at the time. This was one question and one reply per case, with no code edited. No agent chose to change code for a flaky failure, with or without the tool, so it says nothing about wrong fixes.

**So we changed that message and tested it on 44 new failures.** They come from 19 public projects that are not in the tool's data, and none has an earlier record. Each was asked once per column.

| Rerun or check main | Without | Old message | New message |
|---|---|---|---|
| 22 flaky failures (higher is better) | 20 | 15 | **18** |
| 22 real failures (lower is better) | **0** | 1 | 1 |

**The new message also missed our rule, by one case:** it had to do no worse than no tool on the real failures. We use it anyway, because it did better than the old one on flaky failures and the same on real ones. With one reply per case, gaps this small can be luck. In these tests Known Red helped agents when it had a record, and did not help when it had none.

## Does it save an agent work?

Yes when it has a useful record: a rerun that passed, or main broken the same way. Without one, it adds work.

We gave Codex (gpt-6.3-astra) 38 of the same failures as real tasks: the source, the branch's changes, the full log, and the question "rerun, check main, or change the code?". Each was done once from scratch and once with Known Red connected, 76 runs in all.

| | Good next step, from scratch | Good next step, with Known Red | Steps | Tokens | Time |
|---|---|---|---|---|---|
| 18 flaky failures with a useful record | 17 | 18 | 57 → **18** | **37% fewer** | **31% less** |
| 20 others: 9 flaky without proof, 11 real | 17 | 17 | 47 → **79** | **64% more** | **29% more** |
| All 38 | 34 | 35 | 104 → 97 | 9% more | 1% less |

With a useful record the agent made one call and answered, typically in 13 seconds instead of 18. Without one it asked, got nothing it could act on, and then did the normal work as well. **Over all 38 there was no clear saving.** It pays off where the same failures keep coming back and somebody's rerun result was recorded.

Before the run we set five rules, and it met all five:

1. With a useful record: at least as many good next steps as without the tool.
2. With a useful record: fewer tokens in at least 13 of the 18 cases (it was 17), and in the middle case.
3. With a useful record: less time in the middle case.
4. Flaky without proof: at most one good next step fewer.
5. Real failures: no more wrong next steps.

None of these limited the extra cost on the other 20, so we show it here. `node eval/codex.js` prints this table from the 76 runs in `eval/codex.json`.

What this does not show:

- The test ran before log parts were saved, so it says nothing about them.
- We timed the decision, not getting to a green check. Nothing was rerun or edited.
- The 18 failures come from 10 different tests in four projects. It was one model and one run per case, on failures we had worked with before.
- Tokens are input plus output, and most of the input was cached, which is cheaper. Without the cached part it is 15% fewer with a useful record and 9% more on the others.
- Meko ran on the same computer, and GitHub's answers came from saved copies. There were no fix notes in the memory, so searching for similar fixes could only cost time.
- An earlier trial of 2 failures (6 runs) asked for the root cause instead. Known Red saved no time there, and tokens went down in one case and up in the other. We changed the question after seeing that.

# Known Red

**A CI check goes red. Is it your change, or was it already red somewhere else?**

Known Red is a shared memory of failed checks for coding agents, kept in [Meko](https://mekodata.ai). Before an agent touches the code, it asks whether the same test already failed the same way on another branch, and gets one clear instruction.

**When the memory had a useful record, Codex needed 18 steps instead of 57, and 37% fewer tokens.** That is the total over 18 real failures. Without a record, asking costs extra: [both halves are here](#does-it-work).

**[Open the live demo](https://known-red.yadnyeshkolte.workers.dev)**. It is a read-only copy of the history in Meko Cloud. You can paste a failed log there, and it is checked in your browser. If it does not open, there is a [second copy](https://known-red.pages.dev).

[![The first screen: a board with one lamp for each different failure. Lines from 38 branches join and run into one lamp, and from there a green line leads to the answer "Seen before: rerun this commit once"](docs/dashboard.png)](https://known-red.yadnyeshkolte.workers.dev)

Every lamp is a different failure from GitHub, and two months of them can be played back. The one in the picture is a Vite test. When it went red on this branch, it had already failed the same way on 38 others, and 8 reruns of the same commit had passed. On the first screen you make the call yourself before you see that.

### What to check

| Part | What to look at | Proof |
|---|---|---|
| What Meko does here | Memory, shared memory, knowledge base, artifacts, self-learning, conversations and traces | [What each part holds](#how-it-uses-meko), [`src/ledger.js`](src/ledger.js), [`src/notes.js`](src/notes.js) |
| The data | 3,826 real failures of four public projects in two months, none made up | [Browse them](https://known-red.yadnyeshkolte.workers.dev/#/failures), [`data/`](data) |
| Tests and replay | Tests on every push, and a replay that needs no key | [Test runs](https://github.com/yadnyeshkolte/known-red/actions), [`test/`](test), [`eval/`](eval) |
| How it decides | A rerun of the same commit is the proof, and a person approves every cause before agents see it | [The rules](src/match.js), [the answers](#the-answers) |
| Honest results | What works, what does not, and by how much | [Test results](docs/RESULTS.md), [limits](#limits) |

**More than half of these failures were repeats.** 2,009 of the 3,826 had already happened on another branch, with the same test and the same error. Count them yourself without a key: `node eval/repeats.js`.

## The answers

| Answer | When | What the agent is told |
|---|---|---|
| **Seen before** | Same repo, same test, same error on another branch (or on main before this commit), and a rerun of that same commit passed | Rerun once. If it is red again, that proves nothing either way: read the log. It also says how often the first rerun passed. |
| **Main is broken** | Two commits on main failed the same way in the last 7 days, and no rerun has passed since | Check main before you change your code. If you are on main: look at the first failing commit, which it names. |
| **Not proven flaky** | It failed the same way elsewhere, but no rerun ever passed | It could be real. Read the log and your change before you rerun. |
| **Red again** | This commit was already rerun | Red again proves nothing either way. Stop rerunning, and read the log and your change. |
| **No earlier record** | Nothing matches exactly | That proves nothing either way. Judge it from the log and your change. |

It never says "ignore this". If no failed test can be found in a red job, the whole run counts as yours. The one exception is a job that runs nothing itself and only repeats that another job failed, such as Meko's "CI gate". If any job was cancelled or timed out, even that one counts as yours.

## Try it

Testing it for the first time? [DEVELOPER.md](DEVELOPER.md) goes through it step by step and says how to send feedback. The first part needs no account.

You need Node 22 or newer and the [GitHub CLI](https://cli.github.com), signed in. There is nothing to install.

```sh
git clone https://github.com/yadnyeshkolte/known-red && cd known-red
npm test
npm run eval          # replays 39 real CI failures, needs no key
```

Ask about a real failed run before you have a Meko account. This compares it with the public failures in [`data/`](data), and saves nothing:

```sh
node src/cli.js check https://github.com/vitejs/vite/actions/runs/53221863364/attempts/1 --file data/history.jsonl
```

It works for failed runs of the public projects in that file. The file stands still: only with Meko does an answer become part of what the next agent knows.

For your own project, connect Meko in one of two ways:

- **Meko Cloud:** copy `.env.example` to `.env` and put your API key in it. If Meko cannot create the `ci-failures` datapack, add `--pack` with the name of one you have ([more](DEVELOPER.md#2-connect-meko-the-memory)). In a team, one person runs Known Red first and shares the `ci-failures` datapack in Meko, with the Maintainer role. The others join it before their first check, or they get a separate one with the same name.
- **Meko on your computer:** if you already have it, start it and add `--local` to each command. On 1 January 2027 its installer and its GitHub page did not open, so a new setup needs Meko Cloud.

```sh
node src/cli.js import data/failures.json    # 303 real failures from four public projects
node src/cli.js cause data/causes.json       # why some of them fail, and the fix
node src/cli.js serve                        # dashboard on http://127.0.0.1:4310
```

Use it on your own repo:

```sh
node src/cli.js learn owner/repo             # read recent failures
node src/cli.js check <link to a failed run> # ask, and save the reasoning
node src/cli.js rerun <link to the same run> # after a rerun, save what happened
node src/cli.js review                       # approve or reject the causes that agents found
```

### Let it record by itself

One file in your repo makes every failed test it can read, and its rerun, part of the memory, with nobody typing a command. Add your Meko key as a secret called `MEKO_API_KEY`, then save this as `.github/workflows/known-red.yml` on your main branch:

```yaml
name: Known Red
on:
  workflow_run:
    workflows: [Tests]      # the names of the workflows to watch
    types: [completed]      # GitHub also sends this after a rerun
permissions:
  actions: read             # "write" if you turn on rerun
jobs:
  remember:
    if: github.event.workflow_run.conclusion == 'failure' || github.event.workflow_run.run_attempt > 1
    runs-on: ubuntu-latest
    steps:
      - uses: yadnyeshkolte/known-red@main
        with:
          meko-api-key: ${{ secrets.MEKO_API_KEY }}
          # rerun: true     # after "Seen before", run the failed jobs once more by itself
```

The answer is on the summary page of that run. It reads the finished run's logs and never runs its code, so it is safe for pull requests from forks. With `rerun: true` it starts at most one rerun for a run, and only when there is proof.

This repo [uses it on its own tests](.github/workflows/known-red.yml), in a datapack of its own. We tried it with a test that failed on purpose on two branches: first "No earlier record", then the rerun was saved, and [on the second branch](https://github.com/yadnyeshkolte/known-red/actions/runs/52455702324) it said "Seen before on another branch". GitHub shows the summary only when you are signed in.

### Connect a coding agent

```sh
claude mcp add known-red -- node /full/path/to/known-red/src/cli.js mcp
```

Any MCP client works. The tools are `check_failed_run`, `check_failure`, `record_rerun`, `read_saved_log`, `find_similar_fixes` and `record_cause`.

The agent tools cannot approve a finding. `record_cause` only saves a proposal. A person approves it with `node src/cli.js review`, which refuses to run without a terminal. That stops mistakes, not an agent that has a terminal of its own and sets out to get around it.

### Which failure should somebody look into first?

```sh
node src/cli.js next                         # needs psql and any Postgres database
```

Exact matching answers one red check at a time. This question needs the whole history at once: which failures keep coming back, on how many branches, and have no approved cause? The command copies the records from Meko into Postgres and counts them there with [one SQL query](src/sql.js). Put the login in `.env` as `PGHOST`, `PGUSER`, `PGPASSWORD` and `PGDATABASE`. When it is set, agents get a seventh tool, `next_to_investigate`, so an agent with time to spare can pick the most expensive open failure, look for its cause and propose it.

Ours is YugabyteDB AMP, a managed Postgres, beside Meko Cloud. The list [on the site](https://known-red.yadnyeshkolte.workers.dev/#/failures) was counted there, and shows its SQL.

Meko stays the memory. The tables can be dropped and filled again, and no answer to a red check depends on them. Try it on our public data, without a Meko key: `node src/cli.js next --file data/history.jsonl`. The same tables give the same 2,009 of 3,826 repeats as our own code.

## How it uses Meko

The page [Inside Meko](https://known-red.yadnyeshkolte.workers.dev/#/meko) follows one real failure through all of these, with pictures of our Meko dashboard.

| Part of Meko | What it holds |
|---|---|
| **Datapack** | The history of failed checks. Approved causes reach everyone in it, and the owner and Maintainers also share every failure |
| **Memory** | One record per failed test, and one per rerun result |
| **Shared memory** | Approved causes with a link to the fix, and which agent found them, promoted so that everyone in the datapack has them |
| **Artifacts** | The part of a CI log about the failed test. When no cause is known, the answer lists up to three from earlier failures, and `read_saved_log` opens them |
| **Knowledge base** | One short note for each approved cause. An agent that is investigating can look for fixes to similar failures. They are shown as ideas, never as a match |
| **Self-learning** (Meko Cloud) | Every search for a fix note is scored. `gaps` lists the ones that found nothing or only part of an answer, until a new run finds a strong match. After a cause is approved, Meko runs the same search again and shows the match before and after |
| **Conversations and decision traces** | Every answer, with its reasoning and plan, filed under the failure it is about |

Each distinct failure gets its own fixed conversation id. Meko's search ranks by likeness, and in a busy repo the lookalikes push the exact matches out: in our first version, 50 results held none of 20 matching records. Searching inside one case returned every record for all 40 failures we tried on Meko Cloud and all 109 on a local Meko. The code then checks each record again before it uses it.

**One real failure, from the first question to a proven cause** (30 December 2026). A containerd test had failed on 39 branches with "directory not empty".

1. Codex asked about a red run. This test had been seen on 38 other branches, with no cause recorded. Another job in the run could not be read, so the answer for the whole run stayed "treat it as yours". Codex advised one rerun of this job.
2. Claude Code looked into an older failure of the same test, without internet. Its search for a fix found only a note about another problem, which Meko scored 0.52, a partial match. It read the code and proposed a cause: the client does not wait for the server, which is still writing into the folder that the test deletes.
3. We tried that in a small test built from containerd's real code. Unchanged, it failed 353 times in 14,000 runs. With only that cause removed, it failed 0 times in 14,000.
4. A person approved the cause. A new Codex session asked the same question and got it, marked "Found by claude-code, approved by a person".
5. On 1 January we had Meko run Claude Code's search again, and it scored 0.88, a strong match. Known Red had skipped it, because it repeated only the searches that found almost nothing. That is fixed. The new note begins with this test's name and error, so that was expected: the missing note is there now. It is one search, and says nothing about search in general.

![Meko's own chart of that search: 0.52 as asked, 0.88 when it was run again](web/inside/score.webp)

A containerd developer had suggested the same cause in [a pull request](https://github.com/containerd/containerd/pull/13046) in March, which is still open. Neither agent opened it during these runs, but we cannot rule out that a model knew it from training. **Knowing the cause changed neither Codex's advice nor its repair**: [five runs with it and five without all stopped the failure](docs/RESULTS.md#does-a-shared-cause-help-with-the-repair).

It also works between people. We ran it with two Meko accounts: a cause proposed from one was approved from the other, the owner's, and then came with the next answer to the account that had asked.

The loop that makes it better over time: one agent is told "rerun once", the rerun passes, `rerun` records that, and the next agent on another branch gets proof instead of a guess.

## Does it work?

**It missed two of the four marks we set for it.** They were written down before we replayed the red jobs of four public projects from December, in time order. 2,651 of those jobs we had never looked at:

| Mark | Needed | Result |
|---|---|---|
| Told "Seen before", and the first rerun passed | 85%, and 10 points more than "No earlier record" | **Missed:** 75% (100 of 134). "No earlier record" had 86% |
| Went red, then green, and Known Red already knew it | 45% | **Missed:** 42% (128 of 305) |
| Real failures wrongly called "Seen before" | 0 | **Reached:** 0 of 12. We knew these 12 from an earlier test, so they are not part of the 2,651 |
| An outside server did not answer, and a rerun passed | 90% | Too few to tell: 4 of 4 |

This changed the advice. Known Red used to say "red again means it is yours". But of the 34 "Seen before" jobs that were red again, 25 still passed later on the same commit. A second test is [answering new failures before anybody reruns them](docs/LIVE.md).

Earlier and smaller tests, all on real public CI failures. It helps when it has a record, and costs extra when it has none:

| Test | Result |
|---|---|
| **Replay of 39 failures** in time order. Each one sees only what failed before it | 16 of 27 flaky failures get "Seen before". **0 of 12 real failures do** |
| **Codex on 38 of them**, once from scratch and once with Known Red, 76 runs | 18 failures with a useful record: **57 steps became 18, 37% fewer tokens, 31% less time**. 20 others: 64% more tokens, 29% more time. All 38 together: no clear saving |
| **Claude Sonnet's next step** on 39 failures, then on 44 new ones | It helped where there was a record. Where there was none it made answers slightly worse, so **both rounds missed the rule we had set before the run**. We changed the "No earlier record" message after the first |

So it pays off where the same failures keep coming back. In our data, 27 of the 50 jobs that GitHub proves flaky had no earlier record. The samples are small.

[Every table, rule and weakness](docs/RESULTS.md). You can run them yourself, without a key: `node eval/december.js`, `npm run eval` and `node eval/codex.js`.

## Limits

- It reads logs from GitHub Actions for Go, Ginkgo, Vitest, Jest, Node's own test runner, pytest and Python's unittest. When no test failed because an outside server did not answer, it names the server ("Connection to security.ubuntu.com: address not found") and follows the same rules. When every Ginkgo test passed and only deleting the temp folder failed afterwards, it says that too ("Cleanup after the tests passed"). Any other failed build without a failed test has to be read by hand.
- An earlier failure on your own feature branch is never used as evidence, because it may be your own break.
- "Same error" means the same first 24 words after removing numbers, file paths and line references. So "got 5, want 6" and "got 7, want 8" count as the same error.
- What a team shares depends on the role in Meko. We tested this with two Meko Cloud accounts, each with its own key. Approved causes reach everyone. The owner and people with the Maintainer role also get the failures that everyone else saved. A person with the Member role gets the causes and their own failures only. So invite teammates as Maintainers. Agents that share one key share everything.
- It saves part of each failed test's log in your Meko, up to 24,000 characters for each failure. GitHub hides the secrets it knows about, but anything else a test prints is saved too. On Meko's free plan a saved file expires 30 days after it was last read. The datapack's owner can delete files in the Meko portal.
- "The same error" can hide a difference. The saved text of one Kubernetes check ends before the measured value, so a reading of zero and a reading that is too high count as the same failure. We read 28 logs of its two records on 2 January 2027: 10 were zero and 18 too high, and both records held some of each. The count of branches stays right, but a cause has to fit both.
- Meko's free plan has a lifetime limit on searches. A check uses one search for each distinct failed test.

## The code

- `src/match.js`: the rules. The dashboard runs this same file in the browser.
- `src/parse.js`: finds failed tests and their error in a log, and cuts out the part about each one.
- `src/ledger.js`: what is stored in Meko, and how it is read back.
- `src/notes.js`: fix notes, similar fixes, and running weak searches again.
- `src/saved.js`: the saved copy for a first try without Meko.
- `src/sql.js`: the copy in Postgres, and the query for what to look into first.
- `src/check.js`, `src/github.js`: check a run, record a rerun, learn from a repo.
- `src/report.js`: the text an agent receives. The dashboard shows this same text.
- `src/cli.js`, `src/mcp.js`, `src/server.js`, `web/`: the three ways to use it.
- `data/`: public failure records from yugabyte/meko, [vitejs/vite](https://github.com/vitejs/vite), [prometheus/prometheus](https://github.com/prometheus/prometheus) and [containerd/containerd](https://github.com/containerd/containerd). The Meko repo was public when we read it. Since 31 December 2026 GitHub answers "not found" for it, so links to its runs and pull requests do not open. It is 74 of the 3,826 failures and 17 of the 39 replayed cases. `eval/`: the December replay, the 39 cases and the live test.

MIT licence. The font is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License (`web/fonts/OFL.txt`).

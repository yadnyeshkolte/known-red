# Known Red

**A CI check goes red. Is it your change, or was it already red somewhere else?**

From one log, a coding agent has to guess whether it caused a failure. Known Red gives agents a shared memory of failed checks in [Meko](https://mekodata.ai). Before an agent touches the code, it asks whether the same test already failed the same way on another branch, and gets one clear instruction.

**[Open the live demo](https://known-red.pages.dev)**. It is a read-only copy of the history in Meko Cloud. You can paste a failed log there, and it is checked in your browser.

[![The first page: a failure that was seen before, with a map of the branches it was seen on](docs/dashboard.png)](https://known-red.pages.dev)

## The answers

| Answer | When | What the agent is told |
|---|---|---|
| **Seen before** | Same repo, same test, same error on another branch, and a rerun of that same commit passed | Rerun once. If it goes red again, it is yours. |
| **Main is broken** | Two commits on main failed the same way in the last 7 days, and no rerun has passed since | Check main before you change your code. |
| **Not proven flaky** | It failed the same way elsewhere, but no rerun ever passed | It could be real. Investigate it as yours. |
| **Red again** | This commit was already rerun | It is yours. |
| **No earlier record** | Nothing matches exactly | That proves nothing either way. Judge it from the log and your change. |

It never says "ignore this". If the log of any failed job cannot be read, the whole run counts as yours.

## Try it

You need Node 22 or newer and the [GitHub CLI](https://cli.github.com), signed in. There is nothing to install.

```sh
git clone https://github.com/yadnyeshkolte/known-red && cd known-red
npm test
npm run eval          # replays 39 real CI failures, needs no key
```

Then connect Meko in one of two ways:

- **Meko Cloud:** copy `.env.example` to `.env` and put your API key in it.
- **Meko on your computer:** [install it](https://github.com/yugabyte/meko), start it, and add `--local` to each command.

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

### Connect a coding agent

```sh
claude mcp add known-red -- node /full/path/to/known-red/src/cli.js mcp
```

Any MCP client works. The tools are `check_failed_run`, `check_failure`, `record_rerun`, `find_similar_fixes` and `record_cause`.

The agent tools cannot approve a finding. `record_cause` only saves a proposal. A person approves it with `node src/cli.js review`, which refuses to run without a terminal. That stops mistakes, not an agent that has a terminal of its own and sets out to get around it.

## How it uses Meko

| Part of Meko | What it holds |
|---|---|
| **Datapack** | One shared history for all agents that use the same key |
| **Memory** | One record per failed test, and one per rerun result |
| **Shared memory** | Approved causes with a link to the fix, and which agent found them, promoted so that everyone in the datapack has them |
| **Knowledge base** | One short note for each approved cause. An agent that is investigating can look for fixes to similar failures. They are shown as ideas, never as a match |
| **Self-learning** (Meko Cloud) | Every search for a fix note is scored. `gaps` lists the ones that found little. After a cause is approved, Meko runs the same search again and shows the match before and after |
| **Conversations and decision traces** | Every answer, with its reasoning and plan, filed under the failure it is about |

Each distinct failure gets its own fixed conversation id. Meko's search ranks by likeness, and in a busy repo the lookalikes push the exact matches out: in our first version, 50 results held none of 20 matching records. Searching inside one case returned every record for all 40 failures we tried on Meko Cloud and all 109 on a local Meko. The code then checks each record again before it uses it.

The loop that makes it better over time: one agent is told "rerun once", the rerun passes, `rerun` records that, and the next agent on another branch gets proof instead of a guess.

## Does it work?

`npm run eval` replays real failures in time order. Each one only sees failures that started before it.

| | Seen before | Main is broken | Not proven flaky | No earlier record |
|---|---|---|---|---|
| 27 flaky failures (same commit went red, then green) | **16** | 2 | 4 | 5 |
| 12 real failures (fixed by a code or test change) | **0** | 1 | 1 | 10 |

What this does not show:

- The 27 flaky cases were chosen because the same test had failed on another branch before. Of all 50 proven flaky jobs in the data, 16 get "seen before" and 28 have no earlier record at all.
- 12 real failures is a small number. They were labelled by reading each fix, with no second reviewer. Only 2 had failed the same way on another branch before, so the risky case is barely tested.
- This is not a blind test. The log reader was corrected while looking at these same failures, which moved the result from 15 to 16.
- The replay treats a rerun result as known from the moment its run started. In real use it is known a little later.
- We have not measured whether agents using this version write fewer wrong fixes.
- A fix note starts with the failure's own test name and error, so finding it again for the same failure is expected. Whether notes help with a different failure is not measured.

### Does it help an agent?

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

## Limits

- It reads Go, Vitest, Jest and pytest logs from GitHub Actions.
- "Same error" means the same first 24 words after removing numbers, file paths and line references. So "got 5, want 6" and "got 7, want 8" count as the same error.
- Meko Cloud says a member's search covers only their own memories (we have not tested this with two members). Agents that share one key share everything. Teammates with separate keys share the causes, not yet the failure records.
- Meko's free plan has a lifetime limit on searches. A check uses one search for each distinct failed test.

## The code

- `src/match.js`: the rules. The dashboard runs this same file in the browser.
- `src/parse.js`: finds failed tests and their error in a log.
- `src/ledger.js`: what is stored in Meko, and how it is read back.
- `src/notes.js`: fix notes, similar fixes, and running weak searches again.
- `src/check.js`, `src/github.js`: check a run, record a rerun, learn from a repo.
- `src/report.js`: the text an agent receives. The dashboard shows this same text.
- `src/cli.js`, `src/mcp.js`, `src/server.js`, `web/`: the three ways to use it.
- `data/`: public failure records from [yugabyte/meko](https://github.com/yugabyte/meko), [vitejs/vite](https://github.com/vitejs/vite), [prometheus/prometheus](https://github.com/prometheus/prometheus) and [containerd/containerd](https://github.com/containerd/containerd). `eval/`: the 39 cases and the replay.

MIT licence. The font is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License (`web/fonts/OFL.txt`).

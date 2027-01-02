# Try Known Red and tell us what you think

Thank you for testing this. You need no earlier knowledge of the project.

**What it does.** A CI check goes red on your branch. Is it your change, or did the same test already fail the same way on another branch? Known Red keeps a memory of failed checks, looks for the same failure, and gives one clear next step.

**What we want from you.** Run it on a real failed check from your own project and tell us if the answer was right. A wrong or useless answer helps us as much as a good one.

## Part 1: a first look, no Meko account needed

1. Open the [live demo](https://known-red.yadnyeshkolte.workers.dev), make the call on the five red checks, and click a few lamps on the board.
2. Get the code and run its tests. You need [Node](https://nodejs.org) 22 or newer. There is nothing else to install.

```sh
git clone https://github.com/yadnyeshkolte/known-red
cd known-red
npm test          # every test should pass
npm run eval      # replays 39 real failures from public projects
```

The last line of `npm run eval` should say: `Real failures wrongly called "seen before": 0`

3. Ask about a real failed run. This needs the [GitHub CLI](https://cli.github.com), signed in with `gh auth login`, because GitHub shows logs only to people who are signed in.

```sh
node src/cli.js check https://github.com/vitejs/vite/actions/runs/53221863364/attempts/1 --file data/history.jsonl
```

This Vite run failed on 2 January 2027. It is compared with a saved copy of 6,411 public failures from November and December, so the answer should be "Seen before on another branch". You can use any other failed run of vitejs/vite, prometheus/prometheus or containerd/containerd. Nothing is saved. GitHub deletes logs after about three months, so take a newer run if this one is gone.

If you have no time for Part 2, stop here and [send your feedback](#send-your-feedback). It still helps.

## Part 2: your own project

**This works if your project**

- runs its tests on **GitHub Actions**, and
- uses Go, Ginkgo, Vitest, Jest, Node's own test runner, pytest or Python's unittest.

**Please use a public project.** Known Red saves part of each failed test's log in your own Meko Cloud account, so it leaves your computer. Do not use an employer's or a client's project unless you are allowed to.

It only reads from GitHub. It never changes your code, your branches or your runs.

### 1. Sign in to GitHub

Skip this if you did it in Part 1. Install the [GitHub CLI](https://cli.github.com), then:

```sh
gh auth login
```

### 2. Connect Meko, the memory

1. Make a free account on [Meko Cloud](https://cloud.mekodata.ai/signup). Your records go into your own account. We cannot see them.
2. In Meko, open **Settings**, then **API Keys**, and create a key. It is shown only once.
3. Put it in a file that git ignores:

```sh
cp .env.example .env      # then open .env and paste the key after MEKO_API_KEY=
```

**Look at the Datapacks page in Meko before you go on.** Known Red makes its own datapack, called `ci-failures`. On 2 January 2027 Meko answered "Could not create the datapack" on two accounts we know of. If you get that message:

- You have a datapack, such as `meko_default_datapack`: add `--pack meko_default_datapack` to every command below. Known Red's records are then saved beside whatever else is in it.
- You have none: ask somebody to share one with you as Maintainer, and add `--pack` with its name. The owner of that datapack can see what you save in it.

The free plan has a lifetime limit on searches and saved records. This test uses a small part of it: one search for each different failed test you ask about, and one record for each failure it saves.

**Meko on your own computer.** On 1 January 2027 Meko's installer and its GitHub page did not open, so we cannot offer that way to a new tester now. If you already have it, run `meko start` and add `--local` to every command below. Then nothing is saved outside your computer.

### 3. Teach it your project's recent failures

```sh
node src/cli.js learn OWNER/REPO --days 14 --max 30
```

It prints how many failures it saved. GitHub deletes old logs, so some runs may not be readable.

### 4. Ask about one failed run

Pick a run in which a **test** failed. Known Red has nothing to compare when only a lint check, a build or a coverage limit failed. Open the run on GitHub, copy its link, and run:

```sh
node src/cli.js check https://github.com/OWNER/REPO/actions/runs/NUMBER
```

You get one of these answers:

| Answer | Meaning |
|---|---|
| Seen before | It failed the same way elsewhere, and a rerun with no code change passed. Rerun once. |
| Main is failing the same way | The main branch is already broken. Check main before you change your code. |
| Seen on other branches, never proven flaky | It may be real. Look into it. |
| Red again after a rerun | That proves nothing either way. Read the log and your change. |
| No earlier record | Nothing matches. This is the most common answer in a project with few failures. |

**No failed run to try?** Pick one from a busy public project, such as [vitejs/vite](https://github.com/vitejs/vite/actions/workflows/ci.yml?query=is%3Afailure). Use `vitejs/vite` in step 3 too.

### 5. Optional

- **After you rerun a failed job on GitHub:** `node src/cli.js rerun LINK` saves the result, so the next check has proof.
- **See everything it saved:** `node src/cli.js serve`, then open http://127.0.0.1:4310
- **Let a coding agent ask by itself (Claude Code):**

```sh
claude mcp add known-red -- node "$PWD/src/cli.js" mcp
```

## If something goes wrong

| You see | Do this |
|---|---|
| This file has no failures of your project | `--file` knows only the public projects in it. For your own project, do Part 2 |
| MEKO_API_KEY is empty | Do step 2. The file must be called `.env` and be in the `known-red` folder |
| Meko could not create the datapack | This is on Meko's side. Use `--pack` with a datapack that you have, as described in step 2 |
| Pass datapack_id (UUID) | You have a version from before 2 January 2027. Run `git pull` and try again |
| Meko says there were too many requests | Wait a minute and run the command again |
| Cannot reach Meko on this computer | You added `--local`. Leave it out, or run `meko start` |
| The GitHub CLI (gh) is not installed | Do step 1 |
| Many runs "had no readable log" | The logs are too old, or your connection dropped. Try `--days 7` |
| No failed test found in the log | The job failed for another reason, such as a build error, or it uses a test tool we cannot read yet. Please tell us which one |

## Send your feedback

[Open a new issue](https://github.com/yadnyeshkolte/known-red/issues/new) and copy this in. Issues are public, so leave out anything private.

```
Project (or "private"):
Link to the failed run:
What Known Red answered:
Was that right? How do you know?
What would you have done without it?
How long did the setup take?
What was confusing or broken?
Would you use it again? Why, or why not?
May we quote you? (yes / no, and the name to use)
```

Please write what you really think, good or bad.

## Remove it

```sh
claude mcp remove known-red                 # only if you connected Claude Code
```

In the Meko portal, delete the datapack `ci-failures` and then the API key. If you used `--pack` with another datapack, do not delete that one: it can hold other things. Then delete the `known-red` folder. Your `.env` goes with it.

## Want to read the code?

Start with [`src/match.js`](src/match.js), which holds all the rules in one short file. The [README](README.md#the-code) says what each other file does, and [the test results](docs/RESULTS.md) include what did not work.

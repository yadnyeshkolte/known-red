# Try Known Red and tell us what you think

Thank you for testing this. You need no earlier knowledge of the project.

**What it does.** A CI check goes red on your branch. Is it your change, or did the same test already fail the same way on another branch? Known Red keeps a memory of failed checks, looks for the same failure, and gives one clear next step.

**What we want from you.** Run it on a real failed check from your own project and tell us if the answer was right. A wrong or useless answer helps us as much as a good one.

## Part 1: a first look, no account needed

1. Open the [live demo](https://known-red.yadnyeshkolte.workers.dev), make the call on the five red checks, and click a few lamps on the board.
2. Get the code and run its tests. You need [Node](https://nodejs.org) 22 or newer. There is nothing else to install.

```sh
git clone https://github.com/yadnyeshkolte/known-red
cd known-red
npm test          # every test should pass
npm run eval      # replays 39 real failures from public projects
```

The last line of `npm run eval` should say: `Real failures wrongly called "seen before": 0`

If you have no time for Part 2, stop here and [send your feedback](#send-your-feedback). It still helps.

## Part 2: your own project

**This works if your project**

- runs its tests on **GitHub Actions**, and
- uses Go, Ginkgo, Vitest, Jest, Node's own test runner, pytest or Python's unittest.

**Your computer** needs Linux, or a Mac with Apple Silicon and macOS 14 or newer. Meko does not run on Windows.

**Please use a public project.** Known Red saves part of each failed test's log in the Meko on your computer. Do not use an employer's or a client's project unless you are allowed to.

It only reads from GitHub. It never changes your code, your branches or your runs.

### 1. Sign in to GitHub

Install the [GitHub CLI](https://cli.github.com), then:

```sh
gh auth login
```

### 2. Start Meko, the memory

[Meko](https://github.com/yugabyte/meko) is open source. This runs its own installer, so read [their install notes](https://github.com/yugabyte/meko#install) first if you like.

```sh
curl -fsSL https://mekodata.ai/install.sh | sh
meko start
```

You need no Meko account and no API key. Every command below has `--local`, which keeps everything on your computer.

### 3. Teach it your project's recent failures

```sh
node src/cli.js learn OWNER/REPO --local --days 14 --max 30
```

It prints how many failures it saved. GitHub deletes old logs, so some runs may not be readable.

### 4. Ask about one failed run

Open a failed run on GitHub, copy its link, and run:

```sh
node src/cli.js check https://github.com/OWNER/REPO/actions/runs/NUMBER --local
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

- **After you rerun a failed job on GitHub:** `node src/cli.js rerun LINK --local` saves the result, so the next check has proof.
- **See everything it saved:** `node src/cli.js serve --local`, then open http://127.0.0.1:4310
- **Let a coding agent ask by itself (Claude Code):**

```sh
claude mcp add known-red -- node "$PWD/src/cli.js" mcp --local
```

## If something goes wrong

| You see | Do this |
|---|---|
| Cannot reach Meko on this computer | Run `meko start` |
| Meko is not set up on this computer | Do step 2 |
| The GitHub CLI (gh) is not installed | Do step 1 |
| MEKO_API_KEY is empty | Add `--local` to the command |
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
meko-cli delete_datapack ci-failures        # deletes what Known Red saved
meko stop
```

`meko uninstall` removes Meko itself. Then delete the `known-red` folder.

## Want to read the code?

Start with [`src/match.js`](src/match.js), which holds all the rules in one short file. The [README](README.md#the-code) says what each other file does, and [the test results](docs/RESULTS.md) include what did not work.

# The repair test

What is behind ["Does a shared cause help with the repair?"](../../docs/RESULTS.md#does-a-shared-cause-help-with-the-repair).

| File | What it is |
|---|---|
| `repro_test.go`, `labels_test.go` | The small test. Both go in `core/content/repro/` of [containerd](https://github.com/containerd/containerd) |
| `stress.sh` | `stress.sh <full path to repro.test> <seconds> <processors> <label>` runs it again and again in a Docker container without a network |
| `cause.txt` | Is the cause right? The counts for `base` (unchanged), `waits` and `slow`, built from containerd commit `7b1d672` |
| `waits.diff`, `slow.diff` | What those two versions change |
| `diffs/` | What each of the ten Codex runs changed in commit `c5a7a244`, which had failed on GitHub. `with` had Known Red, `without` did not |
| `repairs.txt` | The counts for the ten repairs |
| `cost.csv` | Steps, tokens and seconds of each run |

Build it with `go test -c -o repro.test ./core/content/repro`. With Go 1.27 that is all. We had Go 1.26, so we changed 1.27 to 1.26 in `go.mod` and `vendor/modules.txt` first, and used `-mod=vendor`.

In this small setup two other tests of the same group, `Writer` and `Labels`, fail because of the setup, also with the unchanged code. We only count `CommitErrorState`.

The `.diff` files change containerd's code, which has the Apache 2.0 licence.

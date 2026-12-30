#!/bin/bash
# stress.sh <binary> <seconds> <cpus> <label>: runs only the failing test again and again in a closed container
docker run --rm --network none --cpus "$3" -v "$1":/repro.test:ro -e SECS="$2" golang:1.26 bash -c '
end=$((SECONDS+SECS)); mkdir -p /tmp/o; for w in $(seq 8); do ( mkdir -p /tmp/w$w; export TMPDIR=/tmp/w$w; i=0; while [ $SECONDS -lt $end ]; do /repro.test -test.run "TestRepro/CommitErrorState" -test.count 50 >> /tmp/o/$w 2>&1; i=$((i+50)); echo $i > /tmp/o/n$w; done ) & done; wait
echo "runs $(cat /tmp/o/n* | paste -sd+ | bc 2>/dev/null || awk "{s+=\$1} END {print s}" /tmp/o/n*) same-message failures $(cat /tmp/o/[0-9]* | grep -c "failed to abort c1-commiterror-state: unlinkat.*directory not empty") all failures $(cat /tmp/o/[0-9]* | grep -c -- "--- FAIL: TestRepro/")"
cat /tmp/o/[0-9]* | grep -E "Cleanup failed|panic|Fatal|testsuite.go" | sed -E "s/[0-9a-f]{64}/<id>/;s#/tmp/[^ ]*/ingest#.../ingest#" | sort | uniq -c | sort -rn | head -6' | sed "s/^/[$4] /"

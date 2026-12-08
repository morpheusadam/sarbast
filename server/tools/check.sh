#!/usr/bin/env bash
# The backend gate: fmt, clippy -D warnings, validate, then every test (database tests included).
#
#   source server/tools/test_db.sh <suffix>
#   server/tools/check.sh
#
# Fails when the test database is not configured or when any output contains SKIPPED, so a gate
# can never go green with database tests silently skipped. Builds are serialised across agents
# with the shared build lock.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.cargo/bin:$HOME/.local/bin:$PATH"
export CARGO_BUILD_JOBS=${CARGO_BUILD_JOBS:-4}
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$HOME/server/projects/sarbast-wt/target}
export CARGO_NET_GIT_FETCH_WITH_CLI=true
: "${SARBAST_TEST_DATABASE_URL:?run: source server/tools/test_db.sh <suffix>}"
: "${SARBAST_TEST_OWNER_DATABASE_URL:?run: source server/tools/test_db.sh <suffix>}"
export SARBAST_REQUIRE_DB=1

exec 9>/tmp/sotun-build.lock
flock 9

log=$(mktemp)
trap 'rm -f "$log"' EXIT
run() {
  echo "== $*"
  "$@" 2>&1 | tee -a "$log"
}

run cargo fmt --check
run cargo clippy --workspace --all-targets -j 4 -- -D warnings
run cargo run -q -p sarbast-server -- validate
# cargo-nextest runs every test in its own process, in parallel (Sotun D-PERF-5); cargo test is the
# fallback. Test output is shown for every test so a SKIPPED line can never hide.
if cargo nextest --version >/dev/null 2>&1; then
  run cargo nextest run --workspace --build-jobs 4 --test-threads "${SARBAST_TEST_THREADS:-num-cpus}" \
    --no-fail-fast --success-output final --failure-output final --status-level fail \
    --final-status-level fail
  summary=$(grep -E "^ +Summary " "$log" | tail -1)
else
  run cargo test --workspace -j 4
  summary=""
fi

if grep -q SKIPPED "$log"; then
  echo "FAIL: some tests were SKIPPED" >&2
  exit 1
fi
echo "== summary"
if [ -n "$summary" ]; then
  echo "$summary" | sed -E "s/^ +//"
else
  grep -E "^test result" "$log" | awk '{p+=$4; f+=$6; i+=$8} END {print "passed " p ", failed " f ", ignored " i ", skipped 0"}'
fi
echo "check.sh: OK"

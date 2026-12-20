#!/usr/bin/env bash
# AI eval: the 40 utterances of spec 9.1 (fa, en, ar, ckb, tr, fr) through the Fake provider and the
# real NLU parse/draft pipeline, plus the security corpus. No network, no real model.
#
#   server/tools/ai_eval.sh              eval + agent-level security corpus (no database needed)
#   server/tools/ai_eval.sh --db <sfx>   also run the database security corpus (test DB `sarbast_test_<sfx>`)
#
# Prints `AI_EVAL_SCORE x/40` and the `AI_SECURITY_CASES` lines; exits non-zero on any failure.
set -euo pipefail
cd "$(dirname "$0")/.."

out=$(mktemp)
trap 'rm -f "$out"' EXIT

cargo test -p sarbast-agent --test ai_eval --test ai_security -- --nocapture --test-threads=1 2>&1 | tee "$out" | grep -E 'AI_EVAL_SCORE|AI_SECURITY_CASES|test result|FAILED|panicked' || true

if [ "${1:-}" = "--db" ]; then
  suffix=${2:?usage: ai_eval.sh --db <suffix>}
  # shellcheck disable=SC1091
  source tools/test_db.sh "$suffix"
  cargo test -p sarbast-aidraft --test ai_security -- --nocapture 2>&1 | tee -a "$out" | grep -E 'AI_SECURITY_CASES|test result|FAILED|panicked' || true
fi

if grep -qE 'FAILED|panicked' "$out"; then echo "AI eval: FAILED"; exit 1; fi
grep -q 'AI_EVAL_SCORE 40/40' "$out" || { echo "AI eval: score below 40/40"; exit 1; }
echo "AI eval: OK"

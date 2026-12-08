#!/usr/bin/env bash
# Database for the Sarbast integration tests: `sarbast_test_<suffix>` on the dev Postgres of the
# Sotun checkout (127.0.0.1:55432), owned by `sotun_owner`, usable by `sotun_app`.
#
#   source server/tools/test_db.sh glue           create/refresh the DB (idempotent), export
#                                                 SARBAST_TEST_DATABASE_URL and
#                                                 SARBAST_TEST_OWNER_DATABASE_URL in this shell
#   server/tools/test_db.sh glue cargo test ...   run one command with both exported
#
# One suffix per package (`glue`, `ledger`, ...) so parallel agents never share a database.
# Credentials come from `<sotun>/.env` and `<sotun>/.pgsuper` (both gitignored, read only here);
# nothing secret is ever echoed. If Postgres is down: run `<sotun>/tools/dev_db.sh`.
#
# When sourced it must not kill the caller's shell, so every failure is a `return`.

_sarbast_test_db() {
  set +x
  local suffix=${1:-glue}
  local home=${SOTUN_HOME:-$HOME/server/projects/sotun} port=${SOTUN_PG_PORT:-55432}
  case $suffix in
    "" | *[!a-z0-9_]*) echo "suffix must match [a-z0-9_]+" >&2; return 1 ;;
  esac
  local db=sarbast_test_$suffix
  if [ ! -f "$home/.env" ] || [ ! -f "$home/.pgsuper" ]; then
    echo "need $home/.env and $home/.pgsuper: run $home/tools/dev_db.sh first" >&2
    return 1
  fi
  local app own
  app=$(sed -n 's#^SOTUN_DATABASE_URL=\(postgres://[^/]*\)/.*#\1#p' "$home/.env" | head -1)
  own=$(sed -n 's#^SOTUN_OWNER_DATABASE_URL=\(postgres://[^/]*\)/.*#\1#p' "$home/.env" | head -1)
  if [ -z "$app" ] || [ -z "$own" ]; then
    echo "$home/.env has no database URLs" >&2
    return 1
  fi
  (
    set +x
    export PGPASSWORD
    PGPASSWORD=$(head -1 "$home/.pgsuper")
    q() { psql -X -q -v ON_ERROR_STOP=1 -h 127.0.0.1 -p "$port" -U postgres -d "${2:-postgres}" -tAc "$1"; }
    if ! q "select 1" >/dev/null 2>&1; then
      echo "Postgres is not reachable on 127.0.0.1:$port: run $home/tools/dev_db.sh" >&2
      exit 2
    fi
    [ "$(q "select 1 from pg_database where datname='$db'")" = 1 ] \
      || q "create database $db owner sotun_owner" >/dev/null
    q "revoke all on database $db from public; grant connect on database $db to sotun_app; revoke create on schema public from public" "$db" >/dev/null
  ) || return $?
  # Test databases only: commits do not wait for the WAL flush (Sotun D-PERF-6). A crash can lose
  # the last few test transactions, never corrupt them; production URLs never carry this.
  local sc="?options=-c%20synchronous_commit%3Doff"
  export SARBAST_TEST_DATABASE_URL="$app/$db$sc" SARBAST_TEST_OWNER_DATABASE_URL="$own/$db$sc"
  export SARBAST_TEST_DB_NAME="$db"
}

if (return 0 2>/dev/null); then
  _sarbast_test_db "$@"
  _rc=$?
  unset -f _sarbast_test_db
  return $_rc
else
  _sarbast_test_db "${1:-glue}" || exit $?
  [ $# -gt 0 ] && shift
  if [ $# -eq 0 ]; then
    echo "database '$SARBAST_TEST_DB_NAME' ready. Run: server/tools/test_db.sh <suffix> cargo test --workspace -j 4"
  else
    exec "$@"
  fi
fi

# Sarbast server

The Sarbast backend: a Cargo workspace (edition 2024) that uses the Sotun engine as a library
(git dependency pinned to one revision, `docs/DECISIONS.md` SB-01). Sotun brings HTTP, auth,
tenancy, authorisation, the record store and audit. This workspace adds the seven YAML apps
(`apps/`), one Rust plugin per area, and the shared `sarbast-posting` crate.

## Layout

| Path | What it is |
|---|---|
| `apps/<area>/` | `app.yaml`, `models/*.yaml`, `policies.yaml` for `party`, `ledger`, `setup`, `stock`, `trade`, `money`, `gold` |
| `crates/sarbast-posting` | The shared kernel: `post`/`reverse`, rounding, numbering, module flags, error codes. Read its `README.md` |
| `crates/sarbast-<area>` | One plugin crate per area (capabilities `sb_<area>.*`). Today each answers `health.ping` only |
| `crates/sarbast-server` | The binary: builds the kernel, mounts the HTTP router (`serve`), `validate`, `migrate` |
| `crates/sarbast-testkit` | Test harness: a full in-process kernel and router on a real Postgres |
| `tools/test_db.sh` | Creates a per-package test database and exports its URLs |
| `tools/check.sh` | The gate: fmt, clippy, validate, all tests |

## Run

```sh
cd server
cargo run -p sarbast-server -- validate          # checks the YAML apps and plugins, needs no database
cargo run -p sarbast-server -- migrate           # platform migrations (needs SOTUN_OWNER_DATABASE_URL)
cargo run -p sarbast-server -- serve --migrate   # migrate, then serve (SOTUN_BIND, default 127.0.0.1:8700)
```

Configuration is Sotun's: `SOTUN_DATABASE_URL` (runtime role, RLS applies),
`SOTUN_OWNER_DATABASE_URL` (owner role, migrations only), `SOTUN_ENV=dev` (non-Secure session
cookie for plain http), `SOTUN_BIND`, `SOTUN_APPS_DIR`. When `SOTUN_APPS_DIR` is unset the server uses
`server/apps` of this checkout (a compile-time default). Secrets live in `.env`, which is
gitignored. `GET /healthz` is the liveness probe; everything else is under `/api/v1/`.

## Test

```sh
source server/tools/test_db.sh <suffix>   # one database per package: sarbast_test_<suffix>
server/tools/check.sh                     # fmt, clippy -D warnings, validate, cargo test --workspace
```

`check.sh` sets `SARBAST_REQUIRE_DB=1`, so a database test that would be skipped fails the run
instead. Without the two `SARBAST_TEST_*` URLs, plain `cargo test` prints `SKIPPED` for those
tests and passes. CI (`.github/workflows/server.yml`) runs the same steps against a Postgres 18
service.

## How a request flows

1. The web app calls `/api/v1/t/{slug}/...` (CRUD) or `/api/v1/t/{slug}/cap/{id}` (capability).
2. Sotun checks the session, the CSRF header and the policy of the model or capability.
3. Journal tables are never writable through CRUD (`ledger/policies.yaml`). Every journal write
   goes through `sarbast_posting::post` or `reverse`, which keep Sotun's validation, RLS and audit.

## Known limits

- Posting is not one database transaction (SB-10). Only the last single-row state change makes
  an entry count, so a crash leaves a harmless draft. A cleanup job is a follow-up.
- Document numbers are gap-free per series only while the posting that took them succeeds. A
  number taken and then lost to a crash leaves a hole (see `docs/decisions/glue.md`).

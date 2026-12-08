//! Test kit for Sarbast. Builds the full kernel (Sotun system + seven YAML apps + seven area
//! plugins) and the HTTP router in-process against a real Postgres, and gives helpers to act as a
//! workspace owner or as a member with a role.
//!
//! Needs `SARBAST_TEST_DATABASE_URL` (runtime role) and `SARBAST_TEST_OWNER_DATABASE_URL` (owner
//! role). Get both with `source server/tools/test_db.sh <suffix>`. When they are unset the
//! `harness!` macro prints `SKIPPED ...` and the test returns early; with
//! `SARBAST_REQUIRE_DB=1` or `CI` set (`SARBAST_REQUIRE_DB` is set by `server/tools/check.sh`) it panics instead, so a skipped
//! database test can never pass a gate.
//!
//! ```ignore
//! #[tokio::test]
//! async fn something() {
//!     let Some(h) = sarbast_testkit::harness!() else { return };
//!     let books = sarbast_testkit::fixtures::basic_books(&h.ctx(&h.admin)).await;
//!     let out = h.call(&h.admin, "sb_ledger.health.ping", serde_json::json!({})).await.unwrap();
//! }
//! ```

pub mod fixtures;
mod harness;

pub use harness::{Actor, ApiError, Harness, PASSWORD, skipped};

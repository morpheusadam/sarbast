//! Document numbers from `setup.number_series` (SB-13).
//!
//! `next` reads the series, then bumps `next` with a version-checked update. Concurrent callers
//! collide on the version (412 `record.version_conflict`), re-read and try again, so each caller
//! gets a distinct number and the sequence has no holes among successful calls. A caller that
//! takes a number and then fails leaves a hole; take the number as late as possible, inside the
//! same capability that saves the document.

use std::time::Duration;

use serde_json::json;
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::errors::Code;
use crate::st;

/// A number taken from a series.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Number {
    /// The raw counter value.
    pub value: i64,
    /// `prefix` + the value left-padded with zeros to `padding` digits.
    pub text: String,
}

const MAX_ATTEMPTS: u32 = 200;

/// Take the next number of the series `series_key`.
pub async fn next(ctx: &Ctx, series_key: &str) -> Result<Number> {
    let mut attempt = 0u32;
    loop {
        let series = st::find_one(ctx, "setup", "number_series", json!({ "key": series_key }))
            .await?
            .ok_or_else(|| {
                Code::NotFound.with(
                    format!("number series `{series_key}` does not exist"),
                    &[("series", series_key.to_string())],
                )
            })?;
        let id = st::id_of(&series)?;
        let value = st::int_of(&series, "next").unwrap_or(1);
        let padding = st::int_of(&series, "padding").unwrap_or(0).clamp(0, 30) as usize;
        let prefix = st::str_of(&series, "prefix").unwrap_or("").to_string();
        let patch = st::rec(json!({ "next": value + 1 }));
        match st::update(
            ctx,
            "setup",
            "number_series",
            id,
            st::version_of(&series),
            &patch,
            &[],
        )
        .await
        {
            Ok(_) => {
                return Ok(Number {
                    value,
                    text: format!("{prefix}{value:0padding$}"),
                });
            }
            Err(e) if st::is_stale(&e) && attempt < MAX_ATTEMPTS => {
                attempt += 1;
                // jitter so colliding callers do not retry in lock step
                let jitter = (Uuid::now_v7().as_u128() % 7) as u64;
                // in a unit of work the update already waited for the other writer's commit
                if !sotun_db::in_unit() {
                    tokio::time::sleep(Duration::from_millis(
                        1 + jitter + u64::from(attempt.min(20)),
                    ))
                    .await;
                }
            }
            Err(e) => return Err(e),
        }
    }
}

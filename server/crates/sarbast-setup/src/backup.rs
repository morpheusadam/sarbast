//! Backup file facts: a closing line with the app version, schema version, row counts and the
//! SHA-256 of everything before it, checked again before a restore, plus the ledger check that
//! runs inside the restore transaction.

use std::collections::BTreeMap;

use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sotun_types::Result;
use sqlx::{PgConnection, Row};

use crate::system::VERSION;

/// Table name of the closing line a backup carries.
pub const META_TABLE: &str = "_backup_meta";
/// Layout of the backup file written by this version. A file with a higher number is refused.
pub const SCHEMA_VERSION: i64 = 1;

fn refuse(why: impl Into<String>) -> sotun_types::Error {
    sotun_types::Error::bad_request("backup.corrupt").detail(why.into())
}

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Row counts per table of a backup text (header, manifest and closing lines are not rows).
pub fn counts(ndjson: &str) -> (BTreeMap<String, u64>, u64) {
    let mut tables: BTreeMap<String, u64> = BTreeMap::new();
    let mut rows = 0;
    for line in ndjson.lines() {
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            continue;
        };
        let Some(t) = v["table"].as_str() else {
            continue;
        };
        if t == META_TABLE || t == crate::attachment::MANIFEST_TABLE || t == "_file" {
            continue;
        }
        *tables.entry(t.to_string()).or_default() += 1;
        rows += 1;
    }
    (tables, rows)
}

/// Append the closing line to a finished backup text (which ends with a newline).
pub fn close(mut body: String, created_at: &str) -> String {
    if !body.ends_with('\n') {
        body.push('\n');
    }
    let (tables, rows) = counts(&body);
    let row = json!({
        "app": "sarbast",
        "app_version": VERSION,
        "schema_version": SCHEMA_VERSION,
        "created_at": created_at,
        "rows": rows,
        "tables": tables,
        "sha256": hex(body.as_bytes()),
    });
    body.push_str(&format!("{{\"table\":\"{META_TABLE}\",\"row\":{row}}}\n"));
    body
}

/// What a file says about itself, after its checksum was verified.
#[derive(Debug, Clone)]
pub struct Facts {
    /// False for a file written before closing lines existed (nothing to verify).
    pub has_meta: bool,
    pub app_version: String,
    pub schema_version: i64,
    pub created_at: String,
    pub tables: BTreeMap<String, u64>,
    pub rows: u64,
    /// The text without the closing line.
    pub body: String,
}

/// Read the closing line, refuse a file that was changed or comes from a newer layout.
pub fn inspect(content: &str) -> Result<Facts> {
    let trimmed = content.trim_end_matches('\n');
    let start = trimmed.rfind('\n').map_or(0, |i| i + 1);
    let last = &trimmed[start..];
    let meta = serde_json::from_str::<Value>(last)
        .ok()
        .filter(|v| v["table"] == META_TABLE);
    let Some(meta) = meta else {
        let (tables, rows) = counts(content);
        return Ok(Facts {
            has_meta: false,
            app_version: String::new(),
            schema_version: 0,
            created_at: String::new(),
            tables,
            rows,
            body: content.to_string(),
        });
    };
    let row = &meta["row"];
    let body = &content[..start];
    if row["sha256"].as_str() != Some(hex(body.as_bytes()).as_str()) {
        return Err(refuse("the file was changed: its checksum does not match"));
    }
    let schema_version = row["schema_version"].as_i64().unwrap_or(0);
    if schema_version > SCHEMA_VERSION {
        return Err(
            sotun_types::Error::bad_request("backup.newer").detail(format!(
                "the file uses layout {schema_version}, this app reads up to {SCHEMA_VERSION}"
            )),
        );
    }
    let (tables, rows) = counts(body);
    let stated: BTreeMap<String, u64> = row["tables"]
        .as_object()
        .map(|o| {
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_u64().unwrap_or(0)))
                .collect()
        })
        .unwrap_or_default();
    if stated != tables || row["rows"].as_u64() != Some(rows) {
        return Err(refuse("the row counts do not match the file"));
    }
    Ok(Facts {
        has_meta: true,
        app_version: row["app_version"].as_str().unwrap_or_default().to_string(),
        schema_version,
        created_at: row["created_at"].as_str().unwrap_or_default().to_string(),
        tables,
        rows,
        body: body.to_string(),
    })
}

/// The company name stored in a backup text (empty when the file has none).
pub fn company_name(body: &str) -> String {
    body.lines()
        .filter(|l| l.contains("\"setup_company\""))
        .find_map(|l| {
            serde_json::from_str::<Value>(l)
                .ok()
                .filter(|v| v["table"] == "setup_company")
                .and_then(|v| v["row"]["name"].as_str().map(str::to_string))
        })
        .unwrap_or_default()
}

/// Ledger state of a workspace schema: entries, lines, entries whose base debit and credit differ,
/// and the two totals. Run inside the restore transaction so a bad restore rolls back.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LedgerCheck {
    pub entries: i64,
    pub lines: i64,
    pub unbalanced: i64,
    pub debit_minor: String,
    pub credit_minor: String,
}

impl LedgerCheck {
    pub fn ok(&self) -> bool {
        self.unbalanced == 0 && self.debit_minor == self.credit_minor
    }

    pub fn json(&self) -> Value {
        json!({
            "entries": self.entries, "lines": self.lines, "unbalanced": self.unbalanced,
            "debit_minor": self.debit_minor, "credit_minor": self.credit_minor, "ok": self.ok(),
        })
    }
}

/// Count and balance the posted entries of `schema` (already quoted-safe: made by `schema_name`).
pub async fn ledger_check(conn: &mut PgConnection, schema: &str) -> Result<LedgerCheck> {
    let q = |t: &str| sotun_store::names::qt(schema, t);
    let (e, l) = (q("ledger_journal_entry"), q("ledger_journal_line"));
    let states = sarbast_posting::sql::COUNTED_STATES;
    let totals = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select (select count(*) from {e} where archived_at is null)::bigint as entries, \
                count(*)::bigint as lines, \
                coalesce(sum(l.base_debit_minor), 0)::text as d, \
                coalesce(sum(l.base_credit_minor), 0)::text as c \
         from {l} l join {e} e on e.id = l.entry \
         where e.state in {states} and e.archived_at is null and l.archived_at is null"
    )))
    .fetch_one(&mut *conn)
    .await?;
    let bad = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select count(*)::bigint as n from (select e.id from {l} l join {e} e on e.id = l.entry \
         where e.state in {states} and e.archived_at is null and l.archived_at is null \
         group by e.id having sum(l.base_debit_minor) <> sum(l.base_credit_minor)) x"
    )))
    .fetch_one(&mut *conn)
    .await?;
    Ok(LedgerCheck {
        entries: totals.get("entries"),
        lines: totals.get("lines"),
        unbalanced: bad.get("n"),
        debit_minor: totals.get("d"),
        credit_minor: totals.get("c"),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> String {
        let mut t = String::from("{\"format\":\"sotun-backup/1\",\"tables\":[\"a\"]}\n");
        t.push_str("{\"table\":\"a\",\"row\":{\"id\":1}}\n{\"table\":\"a\",\"row\":{\"id\":2}}\n");
        t
    }

    #[test]
    fn closed_file_reads_back_with_its_counts() {
        let closed = close(sample(), "2026-12-20T10:00:00Z");
        let f = inspect(&closed).expect("inspect");
        assert!(f.has_meta);
        assert_eq!((f.rows, f.tables["a"]), (2, 2));
        assert_eq!(f.schema_version, SCHEMA_VERSION);
        assert_eq!(f.body, sample());
    }

    #[test]
    fn a_changed_file_is_refused() {
        let closed = close(sample(), "2026-12-20T10:00:00Z");
        let tampered = closed.replacen("\"id\":2", "\"id\":3", 1);
        assert!(inspect(&tampered).is_err());
    }

    #[test]
    fn a_dropped_row_is_refused() {
        let closed = close(sample(), "2026-12-20T10:00:00Z");
        let dropped = closed.replacen("{\"table\":\"a\",\"row\":{\"id\":2}}\n", "", 1);
        assert!(inspect(&dropped).is_err());
    }

    #[test]
    fn a_file_without_a_closing_line_is_still_readable() {
        let f = inspect(&sample()).expect("legacy file");
        assert!(!f.has_meta);
        assert_eq!(f.rows, 2);
    }
}

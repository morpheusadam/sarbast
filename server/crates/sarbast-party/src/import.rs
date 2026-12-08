//! Spreadsheet import of parties: paste rows `name, phone, city` (first row is the header),
//! preview the issues, then import the clean rows as customers.

use std::collections::HashSet;

use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::party::{NewParty, insert};
use crate::util::{Issue, field_err, phone_ok, split_import};

/// Most rows one import may hold.
pub const MAX_ROWS: usize = 500;

fn text_of(input: &Value) -> Result<String> {
    input
        .get("text")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| field_err("text", "validation", "`text` is required"))
}

/// Issues of every data row (1-based row numbers), given the names already in use.
fn check(header: &[String], body: &[Vec<String>], taken: &HashSet<String>) -> Vec<Issue> {
    let col = |i: usize, d: &str| header.get(i).cloned().unwrap_or_else(|| d.to_string());
    let mut seen = HashSet::new();
    let mut issues = Vec::new();
    for (n, row) in body.iter().enumerate() {
        let name = row.first().map(String::as_str).unwrap_or("");
        if name.is_empty() {
            issues.push(Issue::new(n + 1, col(0, "name"), "required"));
        } else {
            let key = name.to_lowercase();
            if taken.contains(&key) || !seen.insert(key) {
                issues.push(Issue::new(n + 1, col(0, "name"), "duplicate"));
            }
        }
        if let Some(p) = row.get(1).filter(|p| !p.is_empty())
            && !phone_ok(p)
        {
            issues.push(Issue::new(n + 1, col(1, "phone"), "number"));
        }
    }
    issues
}

async fn taken_names(ctx: &Ctx) -> Result<HashSet<String>> {
    let all = st::list_all(ctx, "party", "party", None, &[]).await?;
    Ok(all
        .iter()
        .filter_map(|r| st::str_of(r, "name"))
        .map(str::to_lowercase)
        .collect())
}

/// `sb_party.import.preview` `{text}` -> `ImportPreview` (target `parties`).
pub async fn preview(ctx: &Ctx, input: Value) -> Result<Value> {
    let (header, body) = split_import(&text_of(&input)?, MAX_ROWS)?;
    let issues = check(&header, &body, &taken_names(ctx).await?);
    let rows: Vec<&Vec<String>> = body.iter().take(50).collect();
    Ok(json!({ "target": "parties", "columns": header, "rows": rows, "issues": issues }))
}

/// `sb_party.import.commit` `{text}` -> `{imported}`. Rows with an issue are skipped.
pub async fn commit(ctx: &Ctx, input: Value) -> Result<Value> {
    let (header, body) = split_import(&text_of(&input)?, MAX_ROWS)?;
    let issues = check(&header, &body, &taken_names(ctx).await?);
    let bad: HashSet<usize> = issues.iter().map(|i| i.row).collect();
    let mut imported = 0u32;
    for (n, row) in body.iter().enumerate() {
        if bad.contains(&(n + 1)) {
            continue;
        }
        let cell = |i: usize| row.get(i).cloned().unwrap_or_default();
        let p = NewParty::parse(&json!({
            "name": cell(0), "kind": "customer", "phone": cell(1), "city": cell(2),
        }));
        if let Ok(p) = p
            && insert(ctx, &p).await.is_ok()
        {
            imported += 1;
        }
    }
    Ok(json!({ "imported": imported }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn issues() {
        let header = vec!["name".to_string(), "phone".into(), "city".into()];
        let body = vec![
            vec!["Ali".to_string(), "0750 123 4567".into()],
            vec!["".to_string()],
            vec!["ali".to_string()],
            vec!["Old".to_string(), "abc".into()],
        ];
        let taken: HashSet<String> = ["old".to_string()].into();
        let got: Vec<(usize, String)> = check(&header, &body, &taken)
            .into_iter()
            .map(|i| (i.row, i.code))
            .collect();
        assert_eq!(
            got,
            vec![
                (2, "required".to_string()),
                (3, "duplicate".to_string()),
                (4, "duplicate".to_string()),
                (4, "number".to_string()),
            ]
        );
    }
}

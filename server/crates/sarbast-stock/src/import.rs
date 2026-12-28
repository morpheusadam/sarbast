//! Spreadsheet import of items: paste rows `name, code, price` (first row is the header),
//! preview the issues, then import the clean rows as goods counted in pieces.

use std::collections::HashSet;

use rust_decimal::Decimal;
use sarbast_party::util::{Issue, field_err, split_import};
use sarbast_posting::st;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::item::{NewItem, insert};

/// Most rows one import may hold.
pub const MAX_ROWS: usize = 500;

fn text_of(input: &Value) -> Result<String> {
    input
        .get("text")
        .and_then(Value::as_str)
        .map(str::to_string)
        .ok_or_else(|| field_err("text", "validation", "`text` is required"))
}

/// Issues of every data row (1-based row numbers), given the codes already in use.
fn check(header: &[String], body: &[Vec<String>], taken: &HashSet<String>) -> Vec<Issue> {
    let col = |i: usize, d: &str| header.get(i).cloned().unwrap_or_else(|| d.to_string());
    let mut seen = HashSet::new();
    let mut issues = Vec::new();
    for (n, row) in body.iter().enumerate() {
        let cell = |i: usize| row.get(i).map(String::as_str).unwrap_or("");
        if cell(0).is_empty() {
            issues.push(Issue::new(n + 1, col(0, "name"), "required"));
        }
        let code = cell(1);
        if !code.is_empty() {
            let key = code.to_lowercase();
            if taken.contains(&key) || !seen.insert(key) {
                issues.push(Issue::new(n + 1, col(1, "code"), "duplicate"));
            }
        }
        let price = cell(2);
        if !price.is_empty() && !price.chars().all(|c| c.is_ascii_digit()) {
            issues.push(Issue::new(n + 1, col(2, "price"), "number"));
        }
    }
    issues
}

async fn taken_codes(ctx: &Ctx) -> Result<HashSet<String>> {
    let all = st::list_all(ctx, "stock", "item", None, &[]).await?;
    Ok(all
        .iter()
        .filter_map(|r| st::str_of(r, "code"))
        .map(str::to_lowercase)
        .collect())
}

/// `sb_stock.import.preview` `{text}` -> `ImportPreview` (target `items`).
pub async fn preview(ctx: &Ctx, input: Value) -> Result<Value> {
    let (header, body) = split_import(&text_of(&input)?, MAX_ROWS)?;
    let issues = check(&header, &body, &taken_codes(ctx).await?);
    let rows: Vec<&Vec<String>> = body.iter().take(50).collect();
    Ok(json!({ "target": "items", "columns": header, "rows": rows, "issues": issues }))
}

/// `sb_stock.import.commit` `{text}` -> `{imported}`. Rows with an issue are skipped.
pub async fn commit(ctx: &Ctx, input: Value) -> Result<Value> {
    let (header, body) = split_import(&text_of(&input)?, MAX_ROWS)?;
    let issues = check(&header, &body, &taken_codes(ctx).await?);
    let bad: HashSet<usize> = issues.iter().map(|i| i.row).collect();
    let mut imported = 0u32;
    for (n, row) in body.iter().enumerate() {
        if bad.contains(&(n + 1)) {
            continue;
        }
        let cell = |i: usize| row.get(i).cloned().unwrap_or_default();
        let it = NewItem {
            name: cell(0),
            code: Some(cell(1)).filter(|c| !c.is_empty()),
            category: None,
            unit: "piece".into(),
            price_minor: cell(2).parse().unwrap_or(0),
            cost_minor: 0,
            price_unit: None,
            cost_unit: None,
            reorder_level: Decimal::ZERO,
            barcode: None,
            extra: Default::default(),
        };
        if insert(ctx, &it).await.is_ok() {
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
        let header = vec!["name".to_string(), "code".into(), "price".into()];
        let body = vec![
            vec!["Ring".to_string(), "R-1".into(), "1500".into()],
            vec!["".to_string(), "R-2".into()],
            vec!["Chain".to_string(), "r-1".into(), "12.5".into()],
            vec!["Old".to_string(), "OLD".into()],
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
                (3, "number".to_string()),
                (4, "duplicate".to_string()),
            ]
        );
    }
}

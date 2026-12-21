//! Classification of an edited workbook against its export baseline (spec 4.3 to 4.6).
//!
//! Per field, three values meet: `b` (the baseline, the raw database value at export), `d` (the
//! database value now) and `f` (the file cell). A cell counts as unchanged when it equals what
//! the export would write for `b` (the same render path), so number formats and label text never
//! cause false changes. A changed cell is converted back to a database value `x` (strictly:
//! whole minor units, exact decimals, Jalali text, reference labels) and compared with `d`.
use std::collections::{HashMap, HashSet};
use std::str::FromStr;

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_mcp::AppCatalog;
use sotun_model::{FieldType, ModelDef};
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::export::{ColPlan, Labels, cell_for, plan_columns};
use crate::read::Sheet;
use crate::xlsx::Cell;
use sarbast_posting::st;

/// Largest number of changed rows one changeset may carry.
pub const MAX_CHANGED: usize = 5000;
/// A removal list longer than this (or over a fifth of the file) needs an explicit confirmation.
pub const MASS_REMOVAL_ROWS: usize = 50;

/// What happened to one field since the export.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum FieldClass {
    Unchanged,
    /// Only the file changed it.
    ExcelOnly,
    /// Only the app changed it since the export.
    AppOnly,
    /// Both changed it to the same value.
    BothSame,
    /// Both changed it, differently.
    Conflict,
    /// The file cell cannot be turned into a value of this field.
    Invalid,
}
impl FieldClass {
    pub fn as_str(self) -> &'static str {
        match self {
            FieldClass::Unchanged => "unchanged",
            FieldClass::ExcelOnly => "excel_only",
            FieldClass::AppOnly => "app_only",
            FieldClass::BothSame => "both_same",
            FieldClass::Conflict => "conflict",
            FieldClass::Invalid => "invalid",
        }
    }
}

/// The class of a field from three facts (see module docs).
pub fn classify(file_unchanged: bool, app_changed: bool, excel_equals_app: bool) -> FieldClass {
    match (file_unchanged, app_changed) {
        (true, false) => FieldClass::Unchanged,
        (true, true) => FieldClass::AppOnly,
        (false, false) => FieldClass::ExcelOnly,
        (false, true) if excel_equals_app => FieldClass::BothSame,
        (false, true) => FieldClass::Conflict,
    }
}

/// The class of a row from its field classes.
pub fn row_kind(fields: &[FieldClass], has_error: bool) -> &'static str {
    if has_error || fields.contains(&FieldClass::Invalid) {
        "invalid"
    } else if fields.contains(&FieldClass::Conflict) {
        "conflict"
    } else if fields.contains(&FieldClass::ExcelOnly) {
        "update"
    } else {
        "unchanged"
    }
}

/// Display text of a cell (review screen and equality of text-like cells).
pub fn cell_text(c: &Cell) -> String {
    match c {
        Cell::Empty => String::new(),
        Cell::Text(s) => s.clone(),
        Cell::Num(n) => format!("{n}"),
        Cell::Date(y, m, d) => format!("{y:04}-{m:02}-{d:02}"),
        Cell::DateTime(y, m, d, h, mi, s) => format!("{y:04}-{m:02}-{d:02} {h:02}:{mi:02}:{s:02}"),
        Cell::Bool(b) => b.to_string(),
    }
}

/// Cell equality with the tolerances Excel needs: blank text equals empty, text is trimmed,
/// numbers compare to 1e-9 relative, datetimes to the minute when one side has no seconds.
pub fn cells_eq(a: &Cell, b: &Cell) -> bool {
    match (a, b) {
        (Cell::Empty, Cell::Empty) => true,
        (Cell::Empty, Cell::Text(s)) | (Cell::Text(s), Cell::Empty) => s.trim().is_empty(),
        (Cell::Text(x), Cell::Text(y)) => x.trim() == y.trim(),
        (Cell::Num(x), Cell::Num(y)) => (x - y).abs() <= 1e-9 * x.abs().max(y.abs()).max(1.0),
        (Cell::Bool(x), Cell::Bool(y)) => x == y,
        (Cell::Date(..), Cell::Date(..)) => a == b,
        (Cell::DateTime(y1, m1, d1, h1, i1, s1), Cell::DateTime(y2, m2, d2, h2, i2, s2)) => {
            (y1, m1, d1, h1, i1) == (y2, m2, d2, h2, i2) && (s1 == s2 || (*s1 < 30 && *s2 < 30))
        }
        (Cell::Date(y, m, d), Cell::DateTime(y2, m2, d2, 0, 0, 0))
        | (Cell::DateTime(y2, m2, d2, 0, 0, 0), Cell::Date(y, m, d)) => (y, m, d) == (y2, m2, d2),
        _ => false,
    }
}

fn dec_of(v: &Value) -> Option<Decimal> {
    match v {
        Value::String(s) => Decimal::from_str(s.trim()).ok(),
        Value::Number(n) => Decimal::from_str(&n.to_string()).ok(),
        _ => None,
    }
}

/// A database value in one canonical text, so equal values compare equal whatever their JSON
/// shape (number or string, trailing zeros, date with or without time).
pub fn canon(ty: Option<FieldType>, v: &Value) -> String {
    if v.is_null() {
        return String::new();
    }
    let raw = match v {
        Value::String(s) => s.trim().to_string(),
        Value::Bool(b) => b.to_string(),
        other => other.to_string(),
    };
    match ty {
        Some(FieldType::Int | FieldType::Decimal | FieldType::Money) => match dec_of(v) {
            Some(d) => d.normalize().to_string(),
            None => raw,
        },
        Some(FieldType::Date) => raw.chars().take(10).collect(),
        Some(FieldType::Datetime) => match crate::fmt::parse_iso(&raw) {
            Some((y, m, d, h, mi, s)) => format!("{y:04}-{m:02}-{d:02}T{h:02}:{mi:02}:{s:02}"),
            None => raw,
        },
        Some(FieldType::Ref) => raw.to_ascii_lowercase(),
        _ => raw,
    }
}

fn digits(s: &str) -> String {
    sarbast_nlu::norm::display(s).replace([',', ' ', '\u{a0}'], "")
}

fn cell_decimal(c: &Cell) -> std::result::Result<Option<Decimal>, String> {
    match c {
        Cell::Empty => Ok(None),
        Cell::Num(n) => Decimal::from_str(&format!("{n}"))
            .map(Some)
            .map_err(|_| "not_a_number".to_string()),
        Cell::Text(s) => {
            let t = digits(s);
            if t.is_empty() {
                Ok(None)
            } else {
                Decimal::from_str(&t)
                    .map(Some)
                    .map_err(|_| "not_a_number".to_string())
            }
        }
        _ => Err("not_a_number".to_string()),
    }
}

fn ymd(y: i32, m: u32, d: u32) -> Option<String> {
    time::Date::from_calendar_date(y, time::Month::try_from(m as u8).ok()?, d as u8).ok()?;
    Some(format!("{y:04}-{m:02}-{d:02}"))
}

/// Date text (Gregorian `-` or `/`, or Jalali) to `YYYY-MM-DD`.
type Hms = (u32, u32, u32);
fn date_text(s: &str) -> Option<(String, Option<Hms>)> {
    let t = digits(s);
    let (dpart, tpart) = match t.split_once([' ', 'T']) {
        Some((a, b)) => (a.to_string(), Some(b.to_string())),
        None => (t.clone(), None),
    };
    let p: Vec<&str> = dpart.split(['/', '-']).collect();
    if p.len() != 3 {
        return None;
    }
    let (y, m, d): (i32, u32, u32) = (p[0].parse().ok()?, p[1].parse().ok()?, p[2].parse().ok()?);
    let iso = if y < 1700 {
        let g = sarbast_nlu::date::Date::from_jalali(y, m, d)?;
        ymd(g.y, g.m, g.d)?
    } else {
        ymd(y, m, d)?
    };
    let time = tpart.and_then(|tp| {
        let q: Vec<&str> = tp.trim_end_matches('Z').split(':').collect();
        let h = q.first()?.parse().ok()?;
        let mi = q.get(1).and_then(|x| x.parse().ok()).unwrap_or(0);
        let se = q
            .get(2)
            .and_then(|x| x.split('.').next()?.parse().ok())
            .unwrap_or(0);
        (h < 24 && mi < 60 && se < 60).then_some((h, mi, se))
    });
    Some((iso, time))
}

/// Convert a file cell into the database value of a (non-reference) field. Refs are resolved by
/// the caller. `Err` carries a stable code for the review screen.
pub(crate) fn to_raw(
    p: &ColPlan,
    c: &Cell,
    enum_values: &[String],
) -> std::result::Result<Value, String> {
    if matches!(c, Cell::Empty) || matches!(c, Cell::Text(s) if s.trim().is_empty()) {
        return Ok(Value::Null);
    }
    match p.ty {
        Some(FieldType::Int) if p.minor => {
            let major = cell_decimal(c)?.ok_or("not_a_number")?;
            let minor = major * Decimal::from(10u64.pow(p.scale as u32));
            if minor.fract() != Decimal::ZERO {
                return Err("too_many_decimals".into());
            }
            let lim = Decimal::from(1u64 << 53);
            if minor.abs() > lim {
                return Ok(Value::String(minor.trunc().to_string()));
            }
            let n = minor.to_i64().ok_or("out_of_range")?;
            Ok(json!(n))
        }
        Some(FieldType::Int) => {
            let d = cell_decimal(c)?.ok_or("not_a_number")?;
            if d.fract() != Decimal::ZERO {
                return Err("not_whole".into());
            }
            d.to_i64()
                .map(|n| json!(n))
                .ok_or_else(|| "out_of_range".to_string())
        }
        Some(FieldType::Decimal | FieldType::Money) => {
            let d = cell_decimal(c)?.ok_or("not_a_number")?;
            if d.normalize().scale() > p.scale as u32 {
                return Err("too_many_decimals".into());
            }
            let mut d = d.round_dp(p.scale as u32);
            d.rescale(p.scale as u32);
            Ok(Value::String(d.to_string()))
        }
        Some(FieldType::Bool) => match c {
            Cell::Bool(b) => Ok(Value::Bool(*b)),
            Cell::Num(n) if *n == 0.0 || *n == 1.0 => Ok(Value::Bool(*n == 1.0)),
            Cell::Text(s) => match digits(s).to_lowercase().as_str() {
                "true" | "yes" | "1" => Ok(Value::Bool(true)),
                "false" | "no" | "0" => Ok(Value::Bool(false)),
                _ => Err("not_a_bool".into()),
            },
            _ => Err("not_a_bool".into()),
        },
        Some(FieldType::Date) => match c {
            Cell::Date(y, m, d) | Cell::DateTime(y, m, d, ..) => ymd(*y, *m, *d)
                .map(Value::String)
                .ok_or_else(|| "bad_date".to_string()),
            Cell::Text(s) => date_text(s)
                .map(|(d, _)| Value::String(d))
                .ok_or_else(|| "bad_date".to_string()),
            _ => Err("bad_date".into()),
        },
        Some(FieldType::Datetime) => {
            let (d, (h, mi, s)) = match c {
                Cell::Date(y, m, d) => (ymd(*y, *m, *d), (0, 0, 0)),
                Cell::DateTime(y, m, d, h, mi, s) => (ymd(*y, *m, *d), (*h, *mi, *s)),
                Cell::Text(t) => match date_text(t) {
                    Some((d, tm)) => (Some(d), tm.unwrap_or((0, 0, 0))),
                    None => (None, (0, 0, 0)),
                },
                _ => (None, (0, 0, 0)),
            };
            d.map(|d| Value::String(format!("{d}T{h:02}:{mi:02}:{s:02}Z")))
                .ok_or_else(|| "bad_date".to_string())
        }
        Some(FieldType::Enum) => {
            let t = cell_text(c);
            let t = t.trim();
            enum_values
                .iter()
                .find(|v| v.as_str() == t)
                .or_else(|| enum_values.iter().find(|v| v.eq_ignore_ascii_case(t)))
                .map(|v| Value::String(v.clone()))
                .ok_or_else(|| "not_in_list".to_string())
        }
        _ => match c {
            Cell::Text(s) => Ok(Value::String(s.trim().to_string())),
            Cell::Num(n) => Ok(Value::String(format!("{n}"))),
            Cell::Bool(b) => Ok(Value::String(b.to_string())),
            _ => Ok(Value::String(cell_text(c))),
        },
    }
}

/// One reviewed row (stored as `excel.xs_change`).
#[derive(Clone, Debug)]
pub struct ChangeRow {
    pub kind: &'static str,
    pub record_id: String,
    pub row_no: u32,
    pub label: String,
    pub base_ver: i64,
    pub app_ver: i64,
    pub fields: Vec<Value>,
    pub messages: Vec<String>,
    pub selected: bool,
}

/// The result of classifying a whole workbook.
pub struct Built {
    pub changes: Vec<ChangeRow>,
    pub warnings: Vec<String>,
    pub counts: Value,
    pub mass_removal: bool,
}

/// The party book archives by hiding (`active` off); its generic delete and restore are closed.
pub(crate) fn is_party(app: &str, model: &str) -> bool {
    (app, model) == ("party", "party")
}

/// A record without an `active` flag counts as active.
pub(crate) fn is_active(r: &Record) -> bool {
    r.get("active").and_then(Value::as_bool).unwrap_or(true)
}

fn label_of(def: &ModelDef, r: &Record) -> String {
    let mut tries: Vec<&str> = Vec::new();
    if let Some(d) = def.display.as_deref() {
        tries.push(d);
    }
    tries.extend(["name", "code", "number", "title"]);
    for t in tries {
        if let Some(s) = r.get(t).and_then(Value::as_str)
            && !s.is_empty()
        {
            return s.to_string();
        }
    }
    String::new()
}

/// Label to ids of one reference target, built once per target.
struct RefIndex {
    by: HashMap<(String, String), HashMap<String, Vec<String>>>,
}
impl RefIndex {
    async fn resolve(
        &mut self,
        ctx: &Ctx,
        cat: &AppCatalog,
        labels: &mut Labels,
        to: &(String, String),
        label: &str,
    ) -> std::result::Result<Value, String> {
        if !self.by.contains_key(to) {
            let rows = st::list_all(ctx, &to.0, &to.1, None, &[])
                .await
                .map_err(|_| "ref_unavailable".to_string())?;
            let mut m: HashMap<String, Vec<String>> = HashMap::new();
            for r in &rows {
                if let Some(id) = st::str_of(r, "id") {
                    let l = labels.load(ctx, cat, &to.0, &to.1, id).await;
                    m.entry(l.trim().to_string())
                        .or_default()
                        .push(id.to_string());
                }
            }
            self.by.insert(to.clone(), m);
        }
        match self.by[to].get(label.trim()).map(Vec::as_slice) {
            Some([one]) => Ok(Value::String(one.clone())),
            Some(_) => Err("ref_ambiguous".into()),
            None => {
                if Uuid::parse_str(label.trim())
                    .is_ok_and(|u| self.by[to].values().flatten().any(|i| *i == u.to_string()))
                {
                    Ok(Value::String(label.trim().to_ascii_lowercase()))
                } else {
                    Err("ref_not_found".into())
                }
            }
        }
    }
}

/// Classify every row of `sheet` against the baseline rows of its (workbook, generation).
#[allow(clippy::too_many_arguments)]
pub async fn build(
    ctx: &Ctx,
    cat: &AppCatalog,
    def: &ModelDef,
    app: &str,
    model: &str,
    sheet: &Sheet,
    bases: &[Record],
    mode: &str,
    jalali: bool,
    unit_scale: u8,
    locale: &str,
) -> Result<Built> {
    let (_cols, plans) = plan_columns(def, locale, unit_scale);
    let by_key: HashMap<&str, &ColPlan> = plans.iter().map(|p| (p.key.as_str(), p)).collect();
    let mut warnings = sheet.warnings.clone();
    let mut base: HashMap<String, (i64, serde_json::Map<String, Value>)> = HashMap::new();
    for b in bases {
        if let Some(id) = st::str_of(b, "record_id") {
            let vals = b
                .get("base_vals")
                .and_then(Value::as_object)
                .cloned()
                .unwrap_or_default();
            base.insert(
                id.to_ascii_lowercase(),
                (st::int_of(b, "base_ver").unwrap_or(0), vals),
            );
        }
    }
    let mut labels = Labels {
        cache: HashMap::new(),
    };
    let mut refs = RefIndex { by: HashMap::new() };
    let mut seen: HashSet<String> = HashSet::new();
    let mut out: Vec<ChangeRow> = Vec::new();
    let (mut n_unchanged, mut n_app, mut n_same) = (0usize, 0usize, 0usize);
    let unique_fields: Vec<&str> = def
        .fields
        .iter()
        .filter(|(_, f)| f.unique && f.is_stored())
        .map(|(k, _)| k.as_str())
        .collect();
    let mut insert_keys: HashSet<String> = HashSet::new();

    for row in &sheet.rows {
        let idtxt = match &row.cells[0] {
            Cell::Text(s) => s.trim().to_ascii_lowercase(),
            Cell::Empty => String::new(),
            other => cell_text(other),
        };
        let mut messages: Vec<String> = Vec::new();
        for &u in &row.uncached {
            messages.push(format!("formula_no_value:{}", sheet.cols[u].key));
        }
        // Insert candidate: no id.
        if idtxt.is_empty() {
            let mut fields = Vec::new();
            let mut any = false;
            for (ci, c) in sheet.cols.iter().enumerate().skip(2) {
                if sheet.missing.contains(&ci) {
                    continue;
                }
                let Some(p) = by_key.get(c.key.as_str()) else {
                    continue;
                };
                let cell = &row.cells[ci];
                if matches!(cell, Cell::Empty)
                    || matches!(cell, Cell::Text(s) if s.trim().is_empty())
                {
                    continue;
                }
                any = true;
                let f = def.fields.get(&c.key);
                let raw = if p.ty == Some(FieldType::Ref) {
                    match &p.to {
                        Some(to) => {
                            refs.resolve(ctx, cat, &mut labels, to, &cell_text(cell))
                                .await
                        }
                        None => Err("ref_not_found".into()),
                    }
                } else {
                    to_raw(p, cell, f.map(|f| f.values.as_slice()).unwrap_or(&[]))
                };
                match raw {
                    Ok(v) => fields.push(json!({
                        "key": c.key, "label": c.label.clone().unwrap_or_else(|| c.key.clone()),
                        "class": "excel_only", "base": "", "app": "", "excel": cell_text(cell),
                        "excel_raw": v, "app_raw": Value::Null,
                    })),
                    Err(e) => {
                        messages.push(format!("{e}:{}", c.key));
                        fields.push(json!({
                            "key": c.key, "label": c.label.clone().unwrap_or_else(|| c.key.clone()),
                            "class": "invalid", "base": "", "app": "", "excel": cell_text(cell),
                            "excel_raw": Value::Null, "app_raw": Value::Null,
                        }));
                    }
                }
            }
            if !any {
                continue;
            }
            for u in &unique_fields {
                if let Some(f) = fields
                    .iter()
                    .find(|f| f["key"] == *u && f["class"] == "excel_only")
                    && let Some(s) = f["excel_raw"].as_str()
                {
                    if !insert_keys.insert(format!("{u}={s}")) {
                        messages.push(format!("duplicate_key_in_file:{u}"));
                    } else if st::find_one(ctx, app, model, json!({ *u: s }))
                        .await?
                        .is_some()
                    {
                        messages.push(format!("duplicate_key_in_app:{u}"));
                    }
                }
            }
            let label = fields
                .iter()
                .find_map(|f| f["excel"].as_str().filter(|s| !s.is_empty()))
                .unwrap_or("")
                .to_string();
            let bad = !messages.is_empty();
            out.push(ChangeRow {
                kind: if bad { "invalid" } else { "insert" },
                record_id: String::new(),
                row_no: row.no,
                label,
                base_ver: 0,
                app_ver: 0,
                fields,
                messages,
                selected: !bad,
            });
            continue;
        }
        // Existing row.
        let put_invalid = |kind: &'static str, msg: &str, out: &mut Vec<ChangeRow>| {
            out.push(ChangeRow {
                kind,
                record_id: idtxt.clone(),
                row_no: row.no,
                label: String::new(),
                base_ver: 0,
                app_ver: 0,
                fields: vec![],
                messages: vec![msg.to_string()],
                selected: false,
            });
        };
        let Ok(uid) = Uuid::parse_str(&idtxt) else {
            put_invalid("invalid", "bad_id", &mut out);
            continue;
        };
        let Some((base_ver, bvals)) = base.get(&idtxt) else {
            put_invalid("invalid", "not_in_baseline", &mut out);
            continue;
        };
        if !seen.insert(idtxt.clone()) {
            put_invalid("invalid", "duplicate_id", &mut out);
            continue;
        }
        let cur = match st::get(ctx, app, model, uid).await {
            Ok(r) => r,
            Err(_) => {
                put_invalid("conflict", "record_gone", &mut out);
                continue;
            }
        };
        let label = label_of(def, &cur);
        if cur.get("archived_at").is_some_and(|v| !v.is_null()) {
            out.push(ChangeRow {
                kind: "conflict",
                record_id: idtxt.clone(),
                row_no: row.no,
                label,
                base_ver: *base_ver,
                app_ver: st::version_of(&cur),
                fields: vec![],
                messages: vec!["record_archived".into()],
                selected: false,
            });
            continue;
        }
        // A hidden party (archived by an earlier apply, or by the app) whose row is back with
        // Active on: propose bringing it back. Never applied without the reviewer's tick.
        if is_party(app, model)
            && !is_active(&cur)
            && bvals.get("active") == Some(&Value::Bool(false))
            && let Some((ci, p)) = sheet
                .cols
                .iter()
                .enumerate()
                .skip(2)
                .filter(|(ci, c)| c.key == "active" && !sheet.missing.contains(ci))
                .find_map(|(ci, c)| by_key.get(c.key.as_str()).map(|p| (ci, *p)))
            && to_raw(p, &row.cells[ci], &[]).ok() == Some(Value::Bool(true))
        {
            out.push(ChangeRow {
                kind: "restore",
                record_id: idtxt,
                row_no: row.no,
                label,
                base_ver: *base_ver,
                app_ver: st::version_of(&cur),
                fields: vec![],
                messages: vec!["restore_party".into()],
                selected: false,
            });
            continue;
        }
        let mut classes: Vec<FieldClass> = Vec::new();
        let mut fields: Vec<Value> = Vec::new();
        for (ci, c) in sheet.cols.iter().enumerate().skip(2) {
            if sheet.missing.contains(&ci) {
                continue;
            }
            let Some(p) = by_key.get(c.key.as_str()) else {
                continue;
            };
            let b = bvals.get(&c.key).cloned().unwrap_or(Value::Null);
            let d = cur.get(&c.key).cloned().unwrap_or(Value::Null);
            let fcell = &row.cells[ci];
            let bcell = cell_for(ctx, cat, &mut labels, p, &b, jalali).await;
            let mut file_unchanged = cells_eq(fcell, &bcell);
            let app_changed = canon(p.ty, &d) != canon(p.ty, &b);
            let mut x = Value::Null;
            let mut class = FieldClass::Unchanged;
            if !file_unchanged {
                let f = def.fields.get(&c.key);
                let raw = if p.ty == Some(FieldType::Ref) {
                    match &p.to {
                        Some(to) => {
                            refs.resolve(ctx, cat, &mut labels, to, &cell_text(fcell))
                                .await
                        }
                        None => Err("ref_not_found".into()),
                    }
                } else {
                    to_raw(p, fcell, f.map(|f| f.values.as_slice()).unwrap_or(&[]))
                };
                // An empty ref cell is a cleared ref.
                let raw = match (&raw, p.ty, fcell) {
                    (Err(_), Some(FieldType::Ref), Cell::Empty) => Ok(Value::Null),
                    _ => raw,
                };
                match raw {
                    Ok(v) => {
                        if canon(p.ty, &v) == canon(p.ty, &b) {
                            file_unchanged = true;
                        }
                        x = v;
                    }
                    Err(e) => {
                        messages.push(format!("{e}:{}", c.key));
                        class = FieldClass::Invalid;
                    }
                }
            }
            if class != FieldClass::Invalid {
                class = classify(
                    file_unchanged,
                    app_changed,
                    canon(p.ty, &x) == canon(p.ty, &d),
                );
            }
            classes.push(class);
            match class {
                FieldClass::Unchanged => n_unchanged += 1,
                FieldClass::AppOnly => n_app += 1,
                FieldClass::BothSame => n_same += 1,
                _ => {}
            }
            if class != FieldClass::Unchanged {
                let appcell = cell_for(ctx, cat, &mut labels, p, &d, jalali).await;
                fields.push(json!({
                    "key": c.key, "label": c.label.clone().unwrap_or_else(|| c.key.clone()),
                    "class": class.as_str(),
                    "base": cell_text(&bcell), "app": cell_text(&appcell), "excel": cell_text(fcell),
                    "excel_raw": x, "app_raw": d, "base_raw": b,
                }));
            }
        }
        let mut kind = row_kind(&classes, !messages.is_empty());
        if mode == "ins" && matches!(kind, "update" | "conflict") {
            kind = "invalid";
            messages.push("append_only".into());
        }
        if kind == "unchanged" {
            continue;
        }
        out.push(ChangeRow {
            kind,
            record_id: idtxt,
            row_no: row.no,
            label,
            base_ver: *base_ver,
            app_ver: st::version_of(&cur),
            fields,
            messages,
            selected: kind == "update",
        });
    }
    // Removed rows: in the baseline, not in the file.
    let mut removed = 0usize;
    if mode == "rw" {
        let in_file: HashSet<String> = sheet
            .rows
            .iter()
            .filter_map(|r| match &r.cells[0] {
                Cell::Text(s) => Some(s.trim().to_ascii_lowercase()),
                _ => None,
            })
            .collect();
        let mut ids: Vec<&String> = base.keys().filter(|k| !in_file.contains(*k)).collect();
        ids.sort();
        for id in ids {
            let Ok(uid) = Uuid::parse_str(id) else {
                continue;
            };
            let Ok(cur) = st::get(ctx, app, model, uid).await else {
                continue;
            };
            if cur.get("archived_at").is_some_and(|v| !v.is_null()) {
                continue;
            }
            // A party is archived by hiding it: one that is already hidden has nothing to remove.
            if is_party(app, model) && !is_active(&cur) {
                continue;
            }
            removed += 1;
            out.push(ChangeRow {
                kind: "remove",
                record_id: id.clone(),
                row_no: 0,
                label: label_of(def, &cur),
                base_ver: base[id].0,
                app_ver: st::version_of(&cur),
                fields: vec![],
                messages: vec![],
                selected: false,
            });
        }
    }
    let mass_removal =
        removed > MASS_REMOVAL_ROWS || (removed > 0 && removed * 5 > base.len().max(1));
    if mass_removal {
        warnings.push(format!("mass_removal:{removed}"));
    }
    let count = |k: &str| out.iter().filter(|c| c.kind == k).count();
    let counts = json!({
        "rows_in_file": sheet.rows.len(), "baseline_rows": base.len(),
        "update": count("update"), "conflict": count("conflict"), "insert": count("insert"),
        "remove": count("remove"), "restore": count("restore"), "invalid": count("invalid"),
        "fields_unchanged": n_unchanged, "fields_app_only": n_app, "fields_both_same": n_same,
    });
    Ok(Built {
        changes: out,
        warnings,
        counts,
        mass_removal,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn plan(ty: FieldType, scale: u8, minor: bool) -> ColPlan {
        ColPlan {
            key: "k".into(),
            ty: Some(ty),
            to: None,
            scale,
            minor,
        }
    }
    #[test]
    fn field_classes() {
        assert_eq!(classify(true, false, true), FieldClass::Unchanged);
        assert_eq!(classify(true, true, false), FieldClass::AppOnly);
        assert_eq!(classify(false, false, false), FieldClass::ExcelOnly);
        assert_eq!(classify(false, true, true), FieldClass::BothSame);
        assert_eq!(classify(false, true, false), FieldClass::Conflict);
    }
    #[test]
    fn row_kinds() {
        use FieldClass::*;
        assert_eq!(
            row_kind(&[Unchanged, AppOnly, BothSame], false),
            "unchanged"
        );
        assert_eq!(row_kind(&[Unchanged, ExcelOnly], false), "update");
        assert_eq!(row_kind(&[ExcelOnly, Conflict], false), "conflict");
        assert_eq!(row_kind(&[ExcelOnly, Invalid], false), "invalid");
        assert_eq!(row_kind(&[Unchanged], true), "invalid");
    }
    #[test]
    fn cell_equality_tolerances() {
        assert!(cells_eq(&Cell::Empty, &Cell::Text("  ".into())));
        assert!(cells_eq(&Cell::Text(" a ".into()), &Cell::Text("a".into())));
        assert!(cells_eq(&Cell::Num(12.5), &Cell::Num(12.5 + 1e-12)));
        assert!(!cells_eq(&Cell::Num(12.5), &Cell::Num(12.51)));
        assert!(!cells_eq(&Cell::Num(1.0), &Cell::Text("1".into())));
        assert!(cells_eq(
            &Cell::Date(2026, 1, 2),
            &Cell::DateTime(2026, 1, 2, 0, 0, 0)
        ));
        assert!(!cells_eq(&Cell::Date(2026, 1, 2), &Cell::Date(2026, 1, 3)));
    }
    #[test]
    fn canonical_values() {
        assert_eq!(
            canon(Some(FieldType::Money), &json!("12.50")),
            canon(Some(FieldType::Money), &json!("12.5"))
        );
        assert_eq!(
            canon(Some(FieldType::Int), &json!("100")),
            canon(Some(FieldType::Int), &json!(100))
        );
        assert_eq!(
            canon(Some(FieldType::Date), &json!("2026-12-01T00:00:00Z")),
            "2026-12-01"
        );
        assert_eq!(canon(None, &json!(null)), canon(None, &json!("  ")));
        assert_ne!(canon(None, &json!("a")), canon(None, &json!("b")));
    }
    #[test]
    fn minor_money_is_exact() {
        let p = plan(FieldType::Int, 2, true);
        assert_eq!(to_raw(&p, &Cell::Num(12.34), &[]).unwrap(), json!(1234));
        assert_eq!(
            to_raw(&p, &Cell::Text("۱۲٫۳۴".into()), &[]).unwrap(),
            json!(1234)
        );
        assert_eq!(
            to_raw(&p, &Cell::Text("1,234.50".into()), &[]).unwrap(),
            json!(123450)
        );
        assert_eq!(
            to_raw(&p, &Cell::Num(12.345), &[]).unwrap_err(),
            "too_many_decimals"
        );
        assert_eq!(
            to_raw(&p, &Cell::Text("abc".into()), &[]).unwrap_err(),
            "not_a_number"
        );
        // above 2^53 minor units: carried as a string, never a float
        assert_eq!(
            to_raw(&p, &Cell::Text("900719925474099300".into()), &[]).unwrap(),
            json!("90071992547409930000")
        );
        assert_eq!(to_raw(&p, &Cell::Empty, &[]).unwrap(), Value::Null);
    }
    #[test]
    fn decimals_dates_enums_bools() {
        let d = plan(FieldType::Decimal, 3, false);
        assert_eq!(to_raw(&d, &Cell::Num(1.5), &[]).unwrap(), json!("1.500"));
        assert_eq!(
            to_raw(&d, &Cell::Num(1.2345), &[]).unwrap_err(),
            "too_many_decimals"
        );
        let i = plan(FieldType::Int, 0, false);
        assert_eq!(to_raw(&i, &Cell::Num(7.0), &[]).unwrap(), json!(7));
        assert_eq!(to_raw(&i, &Cell::Num(7.5), &[]).unwrap_err(), "not_whole");
        let dt = plan(FieldType::Date, 0, false);
        assert_eq!(
            to_raw(&dt, &Cell::Date(2026, 12, 21), &[]).unwrap(),
            json!("2026-12-21")
        );
        assert_eq!(
            to_raw(&dt, &Cell::Text("1405/09/30".into()), &[]).unwrap(),
            json!("2026-12-21")
        );
        assert_eq!(
            to_raw(&dt, &Cell::Text("۱۴۰۵/۰۹/۳۰".into()), &[]).unwrap(),
            json!("2026-12-21")
        );
        assert_eq!(
            to_raw(&dt, &Cell::Text("2026-13-01".into()), &[]).unwrap_err(),
            "bad_date"
        );
        let e = plan(FieldType::Enum, 0, false);
        let vals = vec!["buy".to_string(), "sell".to_string()];
        assert_eq!(
            to_raw(&e, &Cell::Text("Sell".into()), &vals).unwrap(),
            json!("sell")
        );
        assert_eq!(
            to_raw(&e, &Cell::Text("swap".into()), &vals).unwrap_err(),
            "not_in_list"
        );
        let b = plan(FieldType::Bool, 0, false);
        assert_eq!(to_raw(&b, &Cell::Bool(true), &[]).unwrap(), json!(true));
        assert_eq!(
            to_raw(&b, &Cell::Text("maybe".into()), &[]).unwrap_err(),
            "not_a_bool"
        );
    }
}

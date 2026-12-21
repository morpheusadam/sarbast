//! Reader for the workbooks `sb_excel.export.run` writes (the X2 `_sb` meta format), with the
//! import guard of spec 4.1: size, zip-bomb, XML entity, hostile formula and shape limits.
//! Everything read here is untrusted input (spike S3); nothing is applied by this module.
use std::collections::{BTreeMap, HashSet};
use std::io::{Cursor, Read};

use calamine::{Data, Reader, Xlsx};
use sotun_types::Result;

use crate::xlsx::Cell;
use sarbast_posting::errors::Code;

/// Largest accepted file.
pub const MAX_BYTES: usize = 10 * 1024 * 1024;
/// Largest total uncompressed size of all zip entries.
pub const MAX_UNPACKED: u64 = 200 * 1024 * 1024;
/// Largest uncompressed : compressed ratio of one entry.
pub const MAX_RATIO: u64 = 100;
/// Largest used range.
pub const MAX_ROWS: usize = 100_000;
pub const MAX_COLS: usize = 100;
/// Formula functions that reach outside the file.
const BAD_FORMULA: &[&str] = &[
    "HYPERLINK",
    "WEBSERVICE",
    "CALL(",
    "REGISTER.ID",
    "DDE",
    "RTD(",
    "INDIRECT",
    "FILTERXML",
    "IMPORTDATA",
    "[",
];

/// One `col.N` line of the `_sb` sheet.
#[derive(Clone, Debug)]
pub struct ColMeta {
    pub key: String,
    pub kind: String,
    /// The header text the export wrote (absent in files without it: position decides).
    pub label: Option<String>,
}

/// One data row: its sheet row number (1-based), cells aligned to `Sheet::cols`, and the
/// columns whose formula had no cached value.
#[derive(Clone, Debug)]
pub struct RawRow {
    pub no: u32,
    pub cells: Vec<Cell>,
    pub uncached: Vec<usize>,
}

/// A parsed, guarded workbook.
#[derive(Debug)]
pub struct Sheet {
    pub meta: BTreeMap<String, String>,
    /// Data columns in `_sb` order, including `_id` and `_ver`.
    pub cols: Vec<ColMeta>,
    pub rows: Vec<RawRow>,
    pub warnings: Vec<String>,
    /// Columns of `cols` that are not in the file (deleted by the user): not read, not changed.
    pub missing: Vec<usize>,
}

fn bad(msg: impl AsRef<str>) -> sotun_types::Error {
    Code::Validation.with(msg.as_ref(), &[])
}

/// Zip-level checks before any XML is parsed.
pub fn guard_zip(bytes: &[u8]) -> Result<()> {
    if bytes.is_empty() {
        return Err(bad("excel.empty_file"));
    }
    if bytes.len() > MAX_BYTES {
        return Err(bad("excel.file_too_large"));
    }
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|_| bad("excel.not_xlsx"))?;
    let mut total: u64 = 0;
    for i in 0..z.len() {
        let mut f = z.by_index(i).map_err(|_| bad("excel.not_xlsx"))?;
        let name = f.name().map(|n| n.to_ascii_lowercase()).unwrap_or_default();
        for banned in [
            "vbaproject",
            "externallinks",
            "oleobject",
            "embeddings",
            ".bin",
            "activex",
        ] {
            if name.contains(banned) {
                return Err(bad(format!("excel.unsafe_content:{banned}")));
            }
        }
        total = total.saturating_add(f.size());
        if total > MAX_UNPACKED {
            return Err(bad("excel.zip_bomb"));
        }
        if f.compressed_size() > 0
            && f.size() / f.compressed_size().max(1) > MAX_RATIO
            && f.size() > 1_000_000
        {
            return Err(bad("excel.zip_bomb"));
        }
        if name.ends_with(".xml") || name.ends_with(".rels") {
            let mut head = Vec::with_capacity(2048);
            let _ = f.by_ref().take(2048).read_to_end(&mut head);
            let h = String::from_utf8_lossy(&head).to_ascii_lowercase();
            if h.contains("<!doctype") || h.contains("<!entity") {
                return Err(bad("excel.xml_entity"));
            }
        }
    }
    Ok(())
}

fn serial_date(serial: f64) -> Option<(i32, u32, u32, u32, u32, u32)> {
    if !serial.is_finite() || !(0.0..2_958_466.0).contains(&serial) {
        return None;
    }
    let days = serial.floor() as i32;
    let secs = ((serial - serial.floor()) * 86_400.0).round() as u32;
    let d = time::Date::from_julian_day(2_415_019 + days).ok()?;
    Some((
        d.year(),
        d.month() as u32,
        d.day() as u32,
        secs / 3600 % 24,
        secs / 60 % 60,
        secs % 60,
    ))
}

fn cell_of(d: &Data, kind: &str) -> Cell {
    match d {
        Data::Empty => Cell::Empty,
        Data::String(s) => Cell::Text(s.clone()),
        Data::Bool(b) => Cell::Bool(*b),
        Data::Int(i) => Cell::Num(*i as f64),
        Data::Float(f) => numeric(*f, kind),
        Data::DateTime(dt) => numeric(
            dt.as_f64(),
            if kind == "datetime" {
                "datetime"
            } else {
                "date"
            },
        ),
        Data::DateTimeIso(s) | Data::DurationIso(s) => Cell::Text(s.clone()),
        Data::Error(e) => Cell::Text(format!("#{e:?}")),
    }
}

fn numeric(f: f64, kind: &str) -> Cell {
    match kind {
        "date" => match serial_date(f) {
            Some((y, m, d, ..)) => Cell::Date(y, m, d),
            None => Cell::Num(f),
        },
        "datetime" => match serial_date(f) {
            Some((y, m, d, hh, mi, ss)) => Cell::DateTime(y, m, d, hh, mi, ss),
            None => Cell::Num(f),
        },
        _ => Cell::Num(f),
    }
}

fn text(d: &Data) -> String {
    match d {
        Data::String(s) => s.trim().to_string(),
        Data::Empty => String::new(),
        Data::Float(f) if f.fract() == 0.0 => format!("{}", *f as i64),
        Data::Int(i) => i.to_string(),
        other => other.to_string().trim().to_string(),
    }
}

fn parse_col(i: usize, rest: &str) -> ColMeta {
    let mut it = rest.splitn(3, '|');
    let key = it.next().unwrap_or("").to_string();
    let kind = it.next().unwrap_or("text").to_string();
    let label = it.next().map(str::to_string).filter(|s| !s.is_empty());
    let _ = i;
    ColMeta { key, kind, label }
}

/// Parse and guard one workbook. Whole-file problems are errors; row problems are left to the
/// classifier.
pub fn read(bytes: &[u8]) -> Result<Sheet> {
    guard_zip(bytes)?;
    let mut wb: Xlsx<_> = Xlsx::new(Cursor::new(bytes)).map_err(|_| bad("excel.not_xlsx"))?;
    let names = wb.sheet_names();
    if !names.iter().any(|n| n == "_sb") || !names.iter().any(|n| n == "Data") {
        return Err(bad("excel.not_sarbast_workbook"));
    }
    // Hostile formulas (checked before any cell is trusted).
    if let Ok(f) = wb.worksheet_formula("Data") {
        for (_, _, s) in f.cells() {
            let u = s.to_ascii_uppercase();
            if BAD_FORMULA.iter().any(|b| u.contains(b)) {
                return Err(bad("excel.unsafe_formula"));
            }
        }
    }
    let meta_range = wb
        .worksheet_range("_sb")
        .map_err(|_| bad("excel.not_sarbast_workbook"))?;
    let mut meta = BTreeMap::new();
    let mut cols: Vec<(usize, ColMeta)> = Vec::new();
    for row in meta_range.rows() {
        let k = row.first().map(text).unwrap_or_default();
        let v = row.get(1).map(text).unwrap_or_default();
        if let Some(n) = k.strip_prefix("col.") {
            if let Ok(i) = n.parse::<usize>() {
                cols.push((i, parse_col(i, &v)));
            }
        } else if !k.is_empty() {
            meta.insert(k, v);
        }
    }
    cols.sort_by_key(|(i, _)| *i);
    let cols: Vec<ColMeta> = cols.into_iter().map(|(_, c)| c).collect();
    if cols.len() < 3 || cols[0].key != "_id" || cols[1].key != "_ver" {
        return Err(bad("excel.not_sarbast_workbook"));
    }
    if cols.len() > MAX_COLS {
        return Err(bad("excel.too_many_columns"));
    }
    for need in [
        "workbook_id",
        "tenant_id",
        "export_id",
        "model",
        "schema_version",
        "generation",
        "mode",
    ] {
        if meta.get(need).map(String::is_empty).unwrap_or(true) {
            return Err(bad(format!("excel.meta_missing:{need}")));
        }
    }
    let range = wb
        .worksheet_range("Data")
        .map_err(|_| bad("excel.not_sarbast_workbook"))?;
    let (h, w) = range.get_size();
    if h > MAX_ROWS || w > MAX_COLS * 2 {
        return Err(bad("excel.range_too_large"));
    }
    let start = range.start().unwrap_or((0, 0));
    let all: Vec<&[Data]> = range.rows().collect();
    // Header: the first row (of the first three) that holds an `_id` cell.
    let Some(hi) = all
        .iter()
        .take(3)
        .position(|r| r.iter().any(|c| text(c) == "_id"))
    else {
        return Err(bad("excel.header_missing"));
    };
    let header: Vec<String> = all[hi].iter().map(text).collect();
    let mut seen = HashSet::new();
    for t in header.iter().filter(|t| !t.is_empty()) {
        if !seen.insert(t.clone()) {
            return Err(bad(format!("excel.duplicate_header:{t}")));
        }
    }
    // Column map: meta col i -> header index. `_id`/`_ver` by their own name, others by label
    // (or by position when the file carries no label).
    let mut map: Vec<Option<usize>> = Vec::with_capacity(cols.len());
    let mut warnings = Vec::new();
    for (i, c) in cols.iter().enumerate() {
        let idx = match (&c.label, c.key.as_str()) {
            (_, "_id" | "_ver") => header.iter().position(|t| *t == c.key),
            (Some(l), _) => header.iter().position(|t| t == l),
            (None, _) => (i < header.len()).then_some(i),
        };
        map.push(idx);
    }
    let missing: Vec<usize> = map
        .iter()
        .enumerate()
        .filter(|(_, m)| m.is_none())
        .map(|(i, _)| i)
        .collect();
    if map[0].is_none() {
        return Err(bad("excel.id_column_missing"));
    }
    let known: HashSet<usize> = map.iter().flatten().copied().collect();
    for (i, t) in header.iter().enumerate() {
        if !t.is_empty() && !known.contains(&i) {
            warnings.push(format!("unknown_column:{t}"));
        }
    }
    for &m in &missing {
        warnings.push(format!("column_missing:{}", cols[m].key));
    }
    let formulas = wb.worksheet_formula("Data").ok();
    let mut rows = Vec::new();
    for (ri, r) in all.iter().enumerate().skip(hi + 1) {
        if r.iter().all(|c| matches!(c, Data::Empty)) {
            continue;
        }
        let sheet_row = start.0 + ri as u32 + 1;
        let mut cells = Vec::with_capacity(cols.len());
        let mut uncached = Vec::new();
        for (ci, c) in cols.iter().enumerate() {
            let Some(hidx) = map[ci] else {
                cells.push(Cell::Empty);
                continue;
            };
            let d = r.get(hidx).unwrap_or(&Data::Empty);
            if matches!(d, Data::Empty)
                && let Some(f) = &formulas
                && f.get_value((start.0 + ri as u32, start.1 + hidx as u32))
                    .is_some_and(|s| !s.is_empty())
            {
                uncached.push(ci);
            }
            cells.push(cell_of(d, &c.kind));
        }
        rows.push(RawRow {
            no: sheet_row,
            cells,
            uncached,
        });
    }
    Ok(Sheet {
        meta,
        cols,
        rows,
        warnings,
        missing,
    })
}

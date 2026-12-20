//! Excel live-sync codec (spec `Plan/Specs/Excel-Live-Sync.md` section 3, spikes S2/S3/S4).
//!
//! Pure crate: no database, no engine. It writes a managed workbook
//! (`write_workbook`) and reads one back (`read_workbook`).
//!
//! Layout of a written workbook:
//! - sheet `Data` (visible, RTL when asked): column A `_id` (hidden), column B `_ver` (hidden),
//!   then the model columns. Header row 1 holds the labels; identity is the `_id` cell, never
//!   the row number or the column position (the reader matches columns by label via `_sb`).
//! - sheet `_sb` (very hidden): metadata (`meta` rows) and the column map (`col` rows).
//!
//! Money is an integer count of minor units; in the file it is a numeric cell. Doubles are
//! exact only up to 2^53, so larger values are rejected on write and on read.
use std::collections::{BTreeMap, BTreeSet};
use std::io::Cursor;

use calamine::{Data, Reader, SheetVisible, Xlsx};
use rust_xlsxwriter::{Format, ProtectionOptions, Table, TableColumn, Workbook, XlsxError as WErr};

pub const DATA_SHEET: &str = "Data";
pub const META_SHEET: &str = "_sb";
pub const ID_HEADER: &str = "_id";
pub const VER_HEADER: &str = "_ver";
pub const FORMAT_VERSION: &str = "sbxl-1";
/// Largest integer a double holds exactly.
pub const MAX_EXACT: i64 = 1 << 53;

#[derive(Debug, thiserror::Error)]
pub enum XlsxError {
    #[error("workbook write failed: {0}")]
    Write(String),
    #[error("workbook read failed: {0}")]
    Read(String),
    #[error("missing sheet {0}")]
    MissingSheet(String),
    #[error("invalid spec: {0}")]
    Spec(String),
    #[error("row {row}, column {column}: {reason}")]
    Cell {
        row: u32,
        column: String,
        reason: String,
    },
    #[error("integer {0} is outside the exact range of an Excel number (2^53)")]
    OutOfRange(i64),
}

impl From<WErr> for XlsxError {
    fn from(e: WErr) -> Self {
        XlsxError::Write(e.to_string())
    }
}

/// Type of a model column.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ColumnKind {
    /// Free text (also used for Jalali dates, which must stay text cells).
    Text,
    /// Integer minor units; number format `#,##0`.
    Int,
    /// Decimal with a fixed number of fraction digits (gold weight etc.); read back as a string.
    Decimal { scale: u8 },
}

impl ColumnKind {
    fn tag(self) -> String {
        match self {
            ColumnKind::Text => "text".into(),
            ColumnKind::Int => "int".into(),
            ColumnKind::Decimal { scale } => format!("dec{scale}"),
        }
    }
    fn from_tag(t: &str) -> Option<Self> {
        match t {
            "text" => Some(ColumnKind::Text),
            "int" => Some(ColumnKind::Int),
            _ => t
                .strip_prefix("dec")
                .and_then(|s| s.parse().ok())
                .map(|scale| ColumnKind::Decimal { scale }),
        }
    }
}

#[derive(Debug, Clone)]
pub struct ColumnSpec {
    /// Machine key, stable across label changes (for example `credit_limit`).
    pub key: String,
    /// Localised header label shown in Excel.
    pub label: String,
    pub kind: ColumnKind,
    /// Editable columns are unlocked on editable rows when protection is on.
    pub editable: bool,
    /// Column width in characters (0 = default).
    pub width: u16,
}

impl ColumnSpec {
    pub fn new(key: &str, label: &str, kind: ColumnKind, editable: bool) -> Self {
        Self {
            key: key.into(),
            label: label.into(),
            kind,
            editable,
            width: 0,
        }
    }
}

/// How the Data sheet is protected.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Protection {
    /// No protection: the table can grow (spec 3.4, editable workbooks).
    None,
    /// Whole sheet locked, empty password (read-only workbooks).
    ReadOnly,
    /// Sheet protected; only editable columns of unlocked rows can be changed
    /// (posted rows stay locked). Excel tables cannot grow on a protected sheet.
    LockedRows,
}

#[derive(Debug, Clone)]
pub struct WorkbookSpec {
    pub model: String,
    pub table_name: String,
    pub columns: Vec<ColumnSpec>,
    /// Extra metadata written to `_sb` (workbook_id, tenant_id, generation, unit_scale ...).
    pub meta: BTreeMap<String, String>,
    pub rtl: bool,
    pub protection: Protection,
}

#[derive(Debug, Clone, PartialEq)]
pub enum Cell {
    Empty,
    Text(String),
    Int(i64),
    /// Decimal as a plain string such as `12.345`; written as a number.
    Decimal(String),
}

#[derive(Debug, Clone, PartialEq)]
pub struct RowIn {
    /// Record id (UUIDv7 string).
    pub id: String,
    pub ver: i64,
    /// One cell per spec column, same order.
    pub cells: Vec<Cell>,
    /// Locked rows (posted) cannot be edited when `Protection::LockedRows`.
    pub locked: bool,
}

#[derive(Debug, Clone, PartialEq)]
pub struct RowOut {
    /// 1-based sheet row number (header = 1).
    pub sheet_row: u32,
    /// `None` for a row the user added (empty `_id`).
    pub id: Option<String>,
    pub ver: Option<i64>,
    /// Cells by column key; a column whose header is missing from the sheet is absent
    /// (meaning "no change to that field").
    pub cells: BTreeMap<String, Cell>,
}

#[derive(Debug, Clone)]
pub struct ReadWorkbook {
    pub meta: BTreeMap<String, String>,
    pub columns: Vec<ColumnSpec>,
    /// Labels found in the header row that are not in the column map (user helper columns).
    pub unknown_headers: Vec<String>,
    pub rows: Vec<RowOut>,
}

/// Plain decimal text for a double using the shortest round-trip form, checked against `scale`.
/// `12.5`, scale 3 gives `12.500`; more fraction digits than `scale` is an error.
pub fn float_to_decimal(v: f64, scale: u8) -> Result<String, String> {
    if !v.is_finite() {
        return Err("not a finite number".into());
    }
    let s = format!("{v}");
    if s.contains(['e', 'E']) {
        return Err("number in exponent form".into());
    }
    let (int, frac) = s.split_once('.').unwrap_or((s.as_str(), ""));
    if frac.len() > scale as usize {
        return Err(format!("more than {scale} fraction digits"));
    }
    if scale == 0 {
        return Ok(int.to_string());
    }
    Ok(format!("{int}.{frac:0<w$}", w = scale as usize))
}

fn check_exact(v: i64) -> Result<(), XlsxError> {
    if v.unsigned_abs() > MAX_EXACT as u64 {
        Err(XlsxError::OutOfRange(v))
    } else {
        Ok(())
    }
}

fn cell_err(row: u32, column: &str, reason: impl Into<String>) -> XlsxError {
    XlsxError::Cell {
        row,
        column: column.into(),
        reason: reason.into(),
    }
}

/// Write a managed workbook to bytes.
pub fn write_workbook(spec: &WorkbookSpec, rows: &[RowIn]) -> Result<Vec<u8>, XlsxError> {
    let mut labels = BTreeSet::new();
    let mut keys = BTreeSet::new();
    for c in &spec.columns {
        if c.label == ID_HEADER
            || c.label == VER_HEADER
            || !labels.insert(c.label.clone())
            || !keys.insert(c.key.clone())
        {
            return Err(XlsxError::Spec(format!(
                "duplicate or reserved column {}",
                c.label
            )));
        }
    }
    let mut wb = Workbook::new();
    let ncol = spec.columns.len();
    {
        let ws = wb.add_worksheet();
        ws.set_name(DATA_SHEET)?;
        ws.set_right_to_left(spec.rtl);
        ws.write_string(0, 0, ID_HEADER)?;
        ws.write_string(0, 1, VER_HEADER)?;
        for (i, c) in spec.columns.iter().enumerate() {
            ws.write_string(0, (i + 2) as u16, &c.label)?;
            if c.width > 0 {
                ws.set_column_width((i + 2) as u16, c.width)?;
            }
        }
        ws.set_column_hidden(0)?;
        ws.set_column_hidden(1)?;
        ws.set_freeze_panes(1, 2)?;
        let locked_fmt = Format::new();
        let unlocked_fmt = Format::new().set_unlocked();
        for (r, row) in rows.iter().enumerate() {
            if row.cells.len() != ncol {
                return Err(XlsxError::Spec(format!(
                    "row {} has {} cells, expected {ncol}",
                    r + 2,
                    row.cells.len()
                )));
            }
            let rn = (r + 1) as u32;
            ws.write_string(rn, 0, &row.id)?;
            check_exact(row.ver)?;
            ws.write_number(rn, 1, row.ver as f64)?;
            for (i, (c, cell)) in spec.columns.iter().zip(&row.cells).enumerate() {
                let col = (i + 2) as u16;
                let free = c.editable && !row.locked && spec.protection == Protection::LockedRows;
                let base = if free {
                    unlocked_fmt.clone()
                } else {
                    locked_fmt.clone()
                };
                match (cell, c.kind) {
                    (Cell::Empty, _) => {
                        ws.write_blank(rn, col, &base)?;
                    }
                    (Cell::Text(t), ColumnKind::Text) => {
                        // Always a shared string, never a formula; the quote prefix keeps `=...` inert if re-typed.
                        ws.write_string_with_format(rn, col, t, &base.set_quote_prefix())?;
                    }
                    (Cell::Int(v), ColumnKind::Int) => {
                        check_exact(*v)?;
                        ws.write_number_with_format(
                            rn,
                            col,
                            *v as f64,
                            &base.set_num_format("#,##0"),
                        )?;
                    }
                    (Cell::Decimal(s), ColumnKind::Decimal { scale }) => {
                        let v: f64 = s
                            .parse()
                            .map_err(|_| cell_err(rn + 1, &c.key, "bad decimal"))?;
                        let fmt = if scale == 0 {
                            "0".to_string()
                        } else {
                            format!("0.{}", "0".repeat(scale as usize))
                        };
                        ws.write_number_with_format(rn, col, v, &base.set_num_format(&fmt))?;
                    }
                    _ => return Err(cell_err(rn + 1, &c.key, "cell does not match column kind")),
                }
            }
        }
        if !rows.is_empty() {
            let cols: Vec<TableColumn> = [ID_HEADER.to_string(), VER_HEADER.to_string()]
                .into_iter()
                .chain(spec.columns.iter().map(|c| c.label.clone()))
                .map(|h| TableColumn::new().set_header(h))
                .collect();
            let table = Table::new().set_name(&spec.table_name).set_columns(&cols);
            ws.add_table(0, 0, rows.len() as u32, (ncol + 1) as u16, &table)?;
        } else {
            ws.autofilter(0, 0, 0, (ncol + 1) as u16)?;
        }
        if spec.protection != Protection::None {
            let opts = ProtectionOptions {
                select_locked_cells: true,
                select_unlocked_cells: true,
                sort: spec.protection == Protection::LockedRows,
                use_autofilter: true,
                ..Default::default()
            };
            ws.protect_with_options(&opts);
        }
    }
    {
        let ws = wb.add_worksheet();
        ws.set_name(META_SHEET)?;
        for (i, h) in ["section", "k", "v1", "v2", "v3", "v4"].iter().enumerate() {
            ws.write_string(0, i as u16, *h)?;
        }
        let mut r = 1u32;
        let mut meta = spec.meta.clone();
        meta.insert("format".into(), FORMAT_VERSION.into());
        meta.insert("model".into(), spec.model.clone());
        meta.insert("rtl".into(), spec.rtl.to_string());
        meta.insert(
            "mode".into(),
            if spec.protection == Protection::ReadOnly {
                "ro".into()
            } else {
                "rw".into()
            },
        );
        for (k, v) in &meta {
            ws.write_string(r, 0, "meta")?;
            ws.write_string(r, 1, k)?;
            ws.write_string(r, 2, v)?;
            r += 1;
        }
        for (i, c) in spec.columns.iter().enumerate() {
            ws.write_string(r, 0, "col")?;
            ws.write_string(r, 1, &c.key)?;
            ws.write_string(r, 2, &c.label)?;
            ws.write_string(r, 3, c.kind.tag())?;
            ws.write_string(r, 4, if c.editable { "1" } else { "0" })?;
            ws.write_string(r, 5, (i + 2).to_string())?;
            r += 1;
        }
        ws.set_very_hidden(true);
    }
    wb.worksheet_from_name(DATA_SHEET)?.set_active(true);
    Ok(wb.save_to_buffer()?)
}

fn rd<E: std::fmt::Display>(e: E) -> XlsxError {
    XlsxError::Read(e.to_string())
}

fn text_of(d: &Data) -> String {
    match d {
        Data::String(s) => s.clone(),
        Data::Empty => String::new(),
        other => other.to_string(),
    }
}

fn int_of(d: &Data) -> Result<i64, String> {
    match d {
        Data::Int(i) => Ok(*i),
        Data::Float(f) if f.fract() == 0.0 && f.abs() <= MAX_EXACT as f64 => Ok(*f as i64),
        Data::Float(f) => Err(format!("{f} is not a whole number of minor units")),
        Data::String(_) => Err("text where a number is expected".into()),
        other => Err(format!("unexpected cell {other:?}")),
    }
}

/// Read a managed workbook back. Works on hidden columns and the very hidden `_sb` sheet.
pub fn read_workbook(bytes: &[u8]) -> Result<ReadWorkbook, XlsxError> {
    let mut wb: Xlsx<_> = Xlsx::new(Cursor::new(bytes)).map_err(rd)?;
    let sheets = wb.sheets_metadata().to_vec();
    for need in [META_SHEET, DATA_SHEET] {
        if !sheets.iter().any(|s| s.name == need) {
            return Err(XlsxError::MissingSheet(need.into()));
        }
    }
    let meta_range = wb.worksheet_range(META_SHEET).map_err(rd)?;
    let mut meta = BTreeMap::new();
    let mut columns = Vec::new();
    for row in meta_range.rows().skip(1) {
        let g = |i: usize| row.get(i).map(text_of).unwrap_or_default();
        match g(0).as_str() {
            "meta" => {
                meta.insert(g(1), g(2));
            }
            "col" => {
                let kind = ColumnKind::from_tag(&g(3))
                    .ok_or_else(|| XlsxError::Read(format!("bad kind for {}", g(1))))?;
                columns.push(ColumnSpec {
                    key: g(1),
                    label: g(2),
                    kind,
                    editable: g(4) == "1",
                    width: 0,
                });
            }
            _ => {}
        }
    }
    if meta.get("format").map(String::as_str) != Some(FORMAT_VERSION) {
        return Err(XlsxError::Read("unknown workbook format".into()));
    }
    let range = wb.worksheet_range(DATA_SHEET).map_err(rd)?;
    let mut it = range.rows();
    let header: Vec<String> = it
        .next()
        .map(|r| r.iter().map(text_of).collect())
        .unwrap_or_default();
    let (start_row, _) = range.start().unwrap_or((0, 0));
    let find = |label: &str| header.iter().position(|h| h == label);
    let mut dup = BTreeSet::new();
    for h in header.iter().filter(|h| !h.is_empty()) {
        if !dup.insert(h.clone()) {
            return Err(XlsxError::Read(format!("duplicated header {h}")));
        }
    }
    let id_col = find(ID_HEADER).ok_or_else(|| XlsxError::Read("missing _id column".into()))?;
    let ver_col = find(VER_HEADER);
    let map: Vec<(usize, &ColumnSpec)> = columns
        .iter()
        .filter_map(|c| find(&c.label).map(|i| (i, c)))
        .collect();
    let unknown_headers = header
        .iter()
        .filter(|h| {
            !h.is_empty()
                && h.as_str() != ID_HEADER
                && h.as_str() != VER_HEADER
                && !columns.iter().any(|c| &c.label == *h)
        })
        .cloned()
        .collect();
    let mut rows = Vec::new();
    for (i, row) in it.enumerate() {
        let sheet_row = start_row + 2 + i as u32;
        if row.iter().all(|d| matches!(d, Data::Empty)) {
            continue;
        }
        let id = row
            .get(id_col)
            .map(text_of)
            .filter(|s| !s.trim().is_empty());
        let ver = match ver_col.and_then(|c| row.get(c)) {
            Some(Data::Empty) | None => None,
            Some(d) => Some(int_of(d).map_err(|reason| cell_err(sheet_row, VER_HEADER, reason))?),
        };
        let mut cells = BTreeMap::new();
        for (ci, c) in &map {
            let d = row.get(*ci).unwrap_or(&Data::Empty);
            let dec = |f: f64, scale: u8| {
                float_to_decimal(f, scale).map_err(|reason| cell_err(sheet_row, &c.key, reason))
            };
            let cell = match (d, c.kind) {
                (Data::Empty, _) => Cell::Empty,
                (_, ColumnKind::Text) => Cell::Text(text_of(d)),
                (_, ColumnKind::Int) => {
                    Cell::Int(int_of(d).map_err(|reason| cell_err(sheet_row, &c.key, reason))?)
                }
                (Data::Float(f), ColumnKind::Decimal { scale }) => Cell::Decimal(dec(*f, scale)?),
                (Data::Int(n), ColumnKind::Decimal { scale }) => {
                    Cell::Decimal(dec(*n as f64, scale)?)
                }
                _ => {
                    return Err(cell_err(
                        sheet_row,
                        &c.key,
                        "text where a number is expected",
                    ));
                }
            };
            cells.insert(c.key.clone(), cell);
        }
        rows.push(RowOut {
            sheet_row,
            id,
            ver,
            cells,
        });
    }
    Ok(ReadWorkbook {
        meta,
        columns,
        unknown_headers,
        rows,
    })
}

/// Sheet visibility as stored in the file (the watcher can confirm `_sb` is very hidden).
pub fn sheet_visibility(bytes: &[u8]) -> Result<Vec<(String, SheetVisible)>, XlsxError> {
    let wb: Xlsx<_> = Xlsx::new(Cursor::new(bytes)).map_err(rd)?;
    Ok(wb
        .sheets_metadata()
        .iter()
        .map(|s| (s.name.clone(), s.visible))
        .collect())
}

#[cfg(test)]
mod tests;

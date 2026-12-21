//! Workbook writer: turns a neutral sheet description into an `.xlsx` (the only place that
//! touches `rust_xlsxwriter`, so another writer helper can replace it later).
//!
//! Layout of every workbook: sheet `Data` (an Excel Table `T_<model>`; hidden `_id` / `_ver`
//! columns first), hidden sheet `Lists` (enum choices), very hidden sheet `_sb` (meta). Read-only
//! workbooks get a protected sheet, a grey tab and a banner row above the header.

use rust_xlsxwriter::{
    Color, DataValidation, ExcelDateTime, Format, FormatAlign, Formula, Table, TableColumn,
    Workbook, XlsxError,
};

/// How a column is shown.
#[derive(Clone, Debug, PartialEq)]
pub enum Kind {
    Text,
    Int,
    /// Decimal with this many places.
    Dec(u8),
    /// Money shown in major units with this many places (grouped thousands).
    Money(u8),
    Date,
    DateTime,
    Bool,
}

/// One cell value.
#[derive(Clone, Debug, PartialEq)]
pub enum Cell {
    Empty,
    Text(String),
    Num(f64),
    Date(i32, u32, u32),
    DateTime(i32, u32, u32, u32, u32, u32),
    Bool(bool),
}

/// One column of the Data sheet.
#[derive(Clone, Debug)]
pub struct Column {
    /// Model field key (kept in `_sb`).
    pub key: String,
    pub header: String,
    pub kind: Kind,
    pub hidden: bool,
    pub width: f64,
    /// Allowed values (enum fields): a drop-down on writable sheets.
    pub choices: Vec<String>,
}

/// A whole workbook.
#[derive(Clone, Debug)]
pub struct Spec {
    /// Table name stem (`T_<name>`).
    pub name: String,
    pub rtl: bool,
    /// Read-only workbook: protected sheet, grey tab, banner row.
    pub protect: bool,
    pub banner: String,
    pub columns: Vec<Column>,
    /// One `Vec<Cell>` per row, one cell per column.
    pub rows: Vec<Vec<Cell>>,
    /// Key/value lines of the very hidden `_sb` sheet.
    pub meta: Vec<(String, String)>,
}

fn err(e: XlsxError) -> String {
    e.to_string()
}

fn col_format(kind: &Kind) -> Format {
    match kind {
        Kind::Text | Kind::Bool => Format::new(),
        Kind::Int | Kind::Dec(0) => Format::new().set_num_format("0"),
        Kind::Dec(s) => Format::new().set_num_format(format!("0.{}", "0".repeat(*s as usize))),
        Kind::Money(0) => Format::new().set_num_format("#,##0"),
        Kind::Money(s) => {
            Format::new().set_num_format(format!("#,##0.{}", "0".repeat(*s as usize)))
        }
        Kind::Date => Format::new()
            .set_num_format("yyyy-mm-dd")
            .set_align(FormatAlign::Left),
        Kind::DateTime => Format::new()
            .set_num_format("yyyy-mm-dd hh:mm")
            .set_align(FormatAlign::Left),
    }
}

/// Table column names must be unique and non-empty: repeats get ` (key)` appended.
fn unique_headers(cols: &[Column]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    cols.iter()
        .map(|c| {
            let mut h = if c.header.trim().is_empty() {
                c.key.clone()
            } else {
                c.header.clone()
            };
            if !seen.insert(h.to_lowercase()) {
                h = format!("{h} ({})", c.key);
                seen.insert(h.to_lowercase());
            }
            h
        })
        .collect()
}

/// Build the workbook bytes.
pub fn build(spec: &Spec) -> Result<Vec<u8>, String> {
    let mut wb = Workbook::new();
    let ncols = spec.columns.len();
    if ncols == 0 || spec.rows.is_empty() {
        return Err("empty sheet".into());
    }
    let header_row: u32 = if spec.protect { 1 } else { 0 };
    let first_data = header_row + 1;
    let last_row = header_row + spec.rows.len() as u32;
    let headers = unique_headers(&spec.columns);

    {
        let ws = wb.add_worksheet();
        ws.set_name("Data").map_err(err)?;
        if spec.rtl {
            ws.set_right_to_left(true);
        }
        if spec.protect {
            ws.set_tab_color(Color::RGB(0x9E9E9E));
            let banner_fmt = Format::new()
                .set_bold()
                .set_background_color(Color::RGB(0xEEEEEE))
                .set_font_color(Color::RGB(0x555555));
            if ncols > 1 {
                ws.merge_range(0, 0, 0, (ncols - 1) as u16, &spec.banner, &banner_fmt)
                    .map_err(err)?;
            } else {
                ws.write_string_with_format(0, 0, &spec.banner, &banner_fmt)
                    .map_err(err)?;
            }
        }
        let mut list_cols: Vec<(usize, u16, usize)> = Vec::new(); // (data col, lists col, count)
        let mut lc: u16 = 0;
        for (i, c) in spec.columns.iter().enumerate() {
            if !c.choices.is_empty() {
                list_cols.push((i, lc, c.choices.len()));
                lc += 1;
            }
        }

        let formats: Vec<Format> = spec.columns.iter().map(|c| col_format(&c.kind)).collect();
        for (r, row) in spec.rows.iter().enumerate() {
            let rr = first_data + r as u32;
            for (ci, cell) in row.iter().enumerate().take(ncols) {
                let cc = ci as u16;
                match cell {
                    Cell::Empty => {}
                    Cell::Text(s) => {
                        ws.write_string(rr, cc, s).map_err(err)?;
                    }
                    Cell::Num(n) => {
                        ws.write_number_with_format(rr, cc, *n, &formats[ci])
                            .map_err(err)?;
                    }
                    Cell::Bool(b) => {
                        ws.write_boolean(rr, cc, *b).map_err(err)?;
                    }
                    Cell::Date(y, m, d) => {
                        let dt =
                            ExcelDateTime::from_ymd(*y as u16, *m as u8, *d as u8).map_err(err)?;
                        ws.write_datetime_with_format(rr, cc, &dt, &formats[ci])
                            .map_err(err)?;
                    }
                    Cell::DateTime(y, mo, d, h, mi, s) => {
                        let dt = ExcelDateTime::from_ymd(*y as u16, *mo as u8, *d as u8)
                            .and_then(|x| x.and_hms(*h as u16, *mi as u8, *s as f64))
                            .map_err(err)?;
                        ws.write_datetime_with_format(rr, cc, &dt, &formats[ci])
                            .map_err(err)?;
                    }
                }
            }
        }

        let table_cols: Vec<TableColumn> = headers
            .iter()
            .map(|h| TableColumn::new().set_header(h))
            .collect();
        let table = Table::new()
            .set_name(format!("T_{}", spec.name))
            .set_columns(&table_cols);
        ws.add_table(header_row, 0, last_row, (ncols - 1) as u16, &table)
            .map_err(err)?;

        for (i, c) in spec.columns.iter().enumerate() {
            let cc = i as u16;
            ws.set_column_width(cc, c.width).map_err(err)?;
            if c.hidden {
                ws.set_column_hidden(cc).map_err(err)?;
            }
        }
        if !spec.protect {
            for (di, lcol, n) in &list_cols {
                let letter = col_letter(*lcol);
                let f = Formula::new(format!("=Lists!${letter}$1:${letter}${n}"));
                let dv = DataValidation::new()
                    .allow_list_formula(f)
                    .ignore_blank(true);
                ws.add_data_validation(first_data, *di as u16, last_row, *di as u16, &dv)
                    .map_err(err)?;
            }
        }
        ws.set_freeze_panes(first_data, 0).map_err(err)?;
        if spec.protect {
            ws.protect();
        }
    }

    {
        let ws = wb.add_worksheet();
        ws.set_name("Lists").map_err(err)?;
        let mut lc: u16 = 0;
        for c in &spec.columns {
            if c.choices.is_empty() {
                continue;
            }
            for (r, v) in c.choices.iter().enumerate() {
                ws.write_string(r as u32, lc, v).map_err(err)?;
            }
            lc += 1;
        }
        ws.set_hidden(true);
    }

    {
        let ws = wb.add_worksheet();
        ws.set_name("_sb").map_err(err)?;
        let mut r: u32 = 0;
        for (k, v) in &spec.meta {
            ws.write_string(r, 0, k).map_err(err)?;
            ws.write_string(r, 1, v).map_err(err)?;
            r += 1;
        }
        for (i, c) in spec.columns.iter().enumerate() {
            ws.write_string(r, 0, format!("col.{i}")).map_err(err)?;
            ws.write_string(
                r,
                1,
                format!("{}|{}|{}", c.key, kind_name(&c.kind), headers[i]),
            )
            .map_err(err)?;
            r += 1;
        }
        ws.set_very_hidden(true);
    }

    wb.save_to_buffer().map_err(err)
}

fn kind_name(k: &Kind) -> String {
    match k {
        Kind::Text => "text".into(),
        Kind::Int => "int".into(),
        Kind::Dec(s) => format!("dec{s}"),
        Kind::Money(s) => format!("money{s}"),
        Kind::Date => "date".into(),
        Kind::DateTime => "datetime".into(),
        Kind::Bool => "bool".into(),
    }
}

fn col_letter(mut n: u16) -> String {
    let mut s = String::new();
    loop {
        s.insert(0, (b'A' + (n % 26) as u8) as char);
        if n < 26 {
            break;
        }
        n = n / 26 - 1;
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    fn col(key: &str, kind: Kind, hidden: bool, choices: Vec<String>) -> Column {
        Column {
            key: key.into(),
            header: key.into(),
            kind,
            hidden,
            width: 12.0,
            choices,
        }
    }

    fn spec(protect: bool) -> Spec {
        Spec {
            name: "party".into(),
            rtl: true,
            protect,
            banner: "read only".into(),
            columns: vec![
                col("_id", Kind::Text, true, vec![]),
                col("_ver", Kind::Int, true, vec![]),
                col("name", Kind::Text, false, vec![]),
                col("kind", Kind::Text, false, vec!["a".into(), "b".into()]),
                col("bal", Kind::Money(2), false, vec![]),
                col("day", Kind::Date, false, vec![]),
            ],
            rows: vec![vec![
                Cell::Text("id1".into()),
                Cell::Num(3.0),
                Cell::Text("=SUM(A1)".into()),
                Cell::Text("a".into()),
                Cell::Num(1234.5),
                Cell::Date(2026, 3, 5),
            ]],
            meta: vec![("tenant".into(), "t1".into())],
        }
    }

    #[test]
    fn builds_a_zip() {
        let b = build(&spec(false)).unwrap();
        assert_eq!(&b[..2], b"PK");
        let b2 = build(&spec(true)).unwrap();
        assert!(b2.len() > 1000);
    }

    #[test]
    fn rejects_empty() {
        let mut s = spec(false);
        s.rows.clear();
        assert!(build(&s).is_err());
    }

    #[test]
    fn column_letters() {
        assert_eq!(col_letter(0), "A");
        assert_eq!(col_letter(25), "Z");
        assert_eq!(col_letter(26), "AA");
    }
}

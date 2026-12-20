use std::io::{Cursor, Read};

use rust_xlsxwriter::Workbook;

use super::*;

fn spec(protection: Protection) -> WorkbookSpec {
    let mut meta = BTreeMap::new();
    meta.insert(
        "workbook_id".into(),
        "0195f3a0-0000-7000-8000-000000000001".into(),
    );
    meta.insert("unit_scale".into(), "toman".into());
    WorkbookSpec {
        model: "party".into(),
        table_name: "T_party".into(),
        columns: vec![
            ColumnSpec::new("name", "نام", ColumnKind::Text, true),
            ColumnSpec::new("credit_limit", "سقف اعتبار", ColumnKind::Int, true),
            ColumnSpec::new("weight", "وزن", ColumnKind::Decimal { scale: 3 }, true),
            ColumnSpec::new("balance", "مانده", ColumnKind::Int, false),
        ],
        meta,
        rtl: true,
        protection,
    }
}

fn rows() -> Vec<RowIn> {
    vec![
        RowIn {
            id: "0195f3a0-1111-7000-8000-000000000001".into(),
            ver: 3,
            cells: vec![
                Cell::Text("علی رضایی".into()),
                Cell::Int(12_345_000),
                Cell::Decimal("12.500".into()),
                Cell::Int(-9_000_000_000_000),
            ],
            locked: false,
        },
        RowIn {
            id: "0195f3a0-1111-7000-8000-000000000002".into(),
            ver: 1,
            cells: vec![
                Cell::Text("=1+1".into()),
                Cell::Int(0),
                Cell::Empty,
                Cell::Empty,
            ],
            locked: true,
        },
    ]
}

fn part(bytes: &[u8], name: &str) -> String {
    let mut z = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let mut s = String::new();
    z.by_name(name).unwrap().read_to_string(&mut s).unwrap();
    s
}

#[test]
fn round_trip_ids_versions_values() {
    let bytes = write_workbook(&spec(Protection::None), &rows()).unwrap();
    let rw = read_workbook(&bytes).unwrap();
    assert_eq!(rw.meta["model"], "party");
    assert_eq!(rw.meta["unit_scale"], "toman");
    assert_eq!(
        rw.meta["workbook_id"],
        "0195f3a0-0000-7000-8000-000000000001"
    );
    assert_eq!(rw.meta["mode"], "rw");
    assert_eq!(rw.columns.len(), 4);
    assert_eq!(rw.rows.len(), 2);
    let r0 = &rw.rows[0];
    assert_eq!(r0.sheet_row, 2);
    assert_eq!(
        r0.id.as_deref(),
        Some("0195f3a0-1111-7000-8000-000000000001")
    );
    assert_eq!(r0.ver, Some(3));
    assert_eq!(r0.cells["name"], Cell::Text("علی رضایی".into()));
    assert_eq!(r0.cells["credit_limit"], Cell::Int(12_345_000));
    assert_eq!(r0.cells["weight"], Cell::Decimal("12.500".into()));
    assert_eq!(r0.cells["balance"], Cell::Int(-9_000_000_000_000));
    let r1 = &rw.rows[1];
    assert_eq!(r1.sheet_row, 3);
    assert_eq!(r1.ver, Some(1));
    // a formula-looking string stays text and never becomes a formula
    assert_eq!(r1.cells["name"], Cell::Text("=1+1".into()));
    assert_eq!(r1.cells["weight"], Cell::Empty);
}

#[test]
fn empty_workbook_round_trips_header_only() {
    let bytes = write_workbook(&spec(Protection::None), &[]).unwrap();
    let rw = read_workbook(&bytes).unwrap();
    assert!(rw.rows.is_empty());
    assert_eq!(rw.columns.len(), 4);
}

#[test]
fn hidden_columns_very_hidden_sheet_and_rtl_are_in_the_file() {
    let bytes = write_workbook(&spec(Protection::None), &rows()).unwrap();
    let sheet = part(&bytes, "xl/worksheets/sheet1.xml");
    assert!(sheet.contains("rightToLeft=\"1\""), "RTL missing");
    assert!(
        sheet.contains("min=\"1\" max=\"2\"") && sheet.contains("hidden=\"1\""),
        "columns A and B must be hidden"
    );
    assert!(!sheet.contains("<sheetProtection"));
    assert!(
        part(&bytes, "xl/workbook.xml").contains("state=\"veryHidden\""),
        "meta sheet must be very hidden"
    );
    let vis = sheet_visibility(&bytes).unwrap();
    assert_eq!(vis[0], ("Data".to_string(), SheetVisible::Visible));
    assert_eq!(vis[1], ("_sb".to_string(), SheetVisible::VeryHidden));
    assert!(part(&bytes, "xl/tables/table1.xml").contains("T_party"));
    let styles = part(&bytes, "xl/styles.xml");
    assert!(
        styles.contains("#,##0") && styles.contains("0.000"),
        "number formats missing"
    );
    assert!(styles.contains("quotePrefix=\"1\""));
}

#[test]
fn locked_rows_protection_unlocks_only_editable_cells_of_open_rows() {
    let bytes = write_workbook(&spec(Protection::LockedRows), &rows()).unwrap();
    assert!(
        part(&bytes, "xl/worksheets/sheet1.xml").contains("<sheetProtection"),
        "sheet must be protected"
    );
    assert!(
        part(&bytes, "xl/styles.xml").contains("locked=\"0\""),
        "unlocked xf missing"
    );
    let rw = read_workbook(&bytes).unwrap();
    assert_eq!(rw.meta["mode"], "rw");
    assert_eq!(rw.rows.len(), 2);
}

#[test]
fn read_only_protection_has_no_unlocked_cells() {
    let bytes = write_workbook(&spec(Protection::ReadOnly), &rows()).unwrap();
    assert!(part(&bytes, "xl/worksheets/sheet1.xml").contains("<sheetProtection"));
    assert!(!part(&bytes, "xl/styles.xml").contains("locked=\"0\""));
    assert_eq!(read_workbook(&bytes).unwrap().meta["mode"], "ro");
}

#[test]
fn integers_beyond_2_pow_53_are_rejected() {
    let mut r = rows();
    r[0].cells[1] = Cell::Int(MAX_EXACT + 1);
    assert!(matches!(
        write_workbook(&spec(Protection::None), &r),
        Err(XlsxError::OutOfRange(_))
    ));
    r[0].cells[1] = Cell::Int(MAX_EXACT);
    let rw = read_workbook(&write_workbook(&spec(Protection::None), &r).unwrap()).unwrap();
    assert_eq!(rw.rows[0].cells["credit_limit"], Cell::Int(MAX_EXACT));
}

#[test]
fn spec_errors() {
    let mut r = rows();
    r[0].cells.pop();
    assert!(matches!(
        write_workbook(&spec(Protection::None), &r),
        Err(XlsxError::Spec(_))
    ));
    let mut s = spec(Protection::None);
    s.columns[1].label = "_id".into();
    assert!(matches!(write_workbook(&s, &[]), Err(XlsxError::Spec(_))));
    let mut r = rows();
    r[0].cells[0] = Cell::Int(1);
    assert!(matches!(
        write_workbook(&spec(Protection::None), &r),
        Err(XlsxError::Cell { .. })
    ));
}

#[test]
fn decimal_text_conversion() {
    assert_eq!(float_to_decimal(12.5, 3).unwrap(), "12.500");
    assert_eq!(float_to_decimal(0.1, 3).unwrap(), "0.100");
    assert_eq!(float_to_decimal(7.0, 3).unwrap(), "7.000");
    assert_eq!(float_to_decimal(7.0, 0).unwrap(), "7");
    assert_eq!(
        float_to_decimal(0.1 + 0.2, 3).unwrap_err(),
        "more than 3 fraction digits"
    );
    assert!(float_to_decimal(f64::NAN, 3).is_err());
}

/// Raw workbook written like a user could leave it: reordered columns, a helper column,
/// missing editable columns, a user-added row with no id.
fn hand_made(rows: &[(&str, Option<f64>, &str)], dup_header: bool) -> Vec<u8> {
    let mut wb = Workbook::new();
    let ws = wb.add_worksheet();
    ws.set_name("Data").unwrap();
    let heads = [
        "helper",
        "نام",
        "_ver",
        "_id",
        if dup_header {
            "نام"
        } else {
            "سقف اعتبار"
        },
    ];
    for (i, h) in heads.iter().enumerate() {
        ws.write_string(0, i as u16, *h).unwrap();
    }
    for (r, (id, credit, name)) in rows.iter().enumerate() {
        let rn = (r + 1) as u32;
        ws.write_string(rn, 0, "note").unwrap();
        if !name.is_empty() {
            ws.write_string(rn, 1, *name).unwrap();
        }
        if !id.is_empty() {
            ws.write_number(rn, 2, 5.0).unwrap();
            ws.write_string(rn, 3, *id).unwrap();
        }
        if let Some(c) = credit {
            ws.write_number(rn, 4, *c).unwrap();
        }
    }
    let meta = wb.add_worksheet();
    meta.set_name("_sb").unwrap();
    meta.write_string(0, 0, "section").unwrap();
    meta.write_string(1, 0, "meta").unwrap();
    meta.write_string(1, 1, "format").unwrap();
    meta.write_string(1, 2, FORMAT_VERSION).unwrap();
    let cols: [(&str, &str, &str); 4] = [
        ("name", "نام", "text"),
        ("credit_limit", "سقف اعتبار", "int"),
        ("weight", "وزن", "dec3"),
        ("balance", "مانده", "int"),
    ];
    for (i, (k, l, t)) in cols.iter().enumerate() {
        let r = (i + 2) as u32;
        meta.write_string(r, 0, "col").unwrap();
        meta.write_string(r, 1, *k).unwrap();
        meta.write_string(r, 2, *l).unwrap();
        meta.write_string(r, 3, *t).unwrap();
        meta.write_string(r, 4, "1").unwrap();
    }
    meta.set_very_hidden(true);
    wb.save_to_buffer().unwrap()
}

#[test]
fn matches_by_label_not_position_and_tolerates_user_edits() {
    let bytes = hand_made(
        &[("id-1", Some(100.0), "الف"), ("", Some(5.0), "جدید")],
        false,
    );
    let rw = read_workbook(&bytes).unwrap();
    assert_eq!(rw.unknown_headers, vec!["helper".to_string()]);
    assert_eq!(rw.rows.len(), 2);
    assert_eq!(rw.rows[0].id.as_deref(), Some("id-1"));
    assert_eq!(rw.rows[0].ver, Some(5));
    assert_eq!(rw.rows[0].cells["credit_limit"], Cell::Int(100));
    assert_eq!(rw.rows[0].cells["name"], Cell::Text("الف".into()));
    // removed columns are absent = "no change"
    assert!(!rw.rows[0].cells.contains_key("weight"));
    assert!(!rw.rows[0].cells.contains_key("balance"));
    // user-added row has no id
    assert_eq!(rw.rows[1].id, None);
    assert_eq!(rw.rows[1].ver, None);
}

#[test]
fn bad_user_input_is_a_cell_error_not_a_panic() {
    let bytes = hand_made(&[("id-1", Some(12.55), "x")], false);
    match read_workbook(&bytes) {
        Err(XlsxError::Cell { row, column, .. }) => {
            assert_eq!(row, 2);
            assert_eq!(column, "credit_limit");
        }
        other => panic!("expected cell error, got {other:?}"),
    }
    assert!(matches!(
        read_workbook(&hand_made(&[("id-1", Some(1.0), "x")], true)),
        Err(XlsxError::Read(_))
    ));
}

#[test]
fn foreign_or_corrupt_files_are_errors() {
    assert!(read_workbook(b"not a zip").is_err());
    let mut wb = Workbook::new();
    wb.add_worksheet().write_string(0, 0, "x").unwrap();
    let bytes = wb.save_to_buffer().unwrap();
    assert!(matches!(
        read_workbook(&bytes),
        Err(XlsxError::MissingSheet(_))
    ));
}

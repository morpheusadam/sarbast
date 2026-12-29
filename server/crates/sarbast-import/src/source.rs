//! Reads the books of a Zhmeryar shop, from its own export file or from a backup of its database,
//! as plain data: nothing in the file is ever run.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read};

use rust_decimal::Decimal;
use serde_json::Value;
use sotun_types::{Error, Result};

/// Most bytes a file may unpack to.
const MAX_UNPACKED: u64 = 2 * 1024 * 1024 * 1024;

fn refuse(code: &'static str, why: impl Into<String>) -> Error {
    Error::unprocessable(code).detail(why.into())
}

/// A column value read from text; `None` from `read` means the text does not fit the type.
trait Cell: Sized {
    fn read(v: Option<&str>) -> Option<Self>;
}

impl Cell for i64 {
    fn read(v: Option<&str>) -> Option<Self> {
        v?.trim().parse().ok()
    }
}

impl Cell for bool {
    fn read(v: Option<&str>) -> Option<Self> {
        Some(!matches!(v.map(str::trim), None | Some("" | "0" | "false")))
    }
}

impl Cell for String {
    fn read(v: Option<&str>) -> Option<Self> {
        Some(v.unwrap_or("").trim().to_string())
    }
}

impl Cell for Decimal {
    fn read(v: Option<&str>) -> Option<Self> {
        let v = v.map(str::trim).filter(|v| !v.is_empty()).unwrap_or("0");
        v.parse().or_else(|_| Decimal::from_scientific(v)).ok()
    }
}

impl<T: Cell> Cell for Option<T> {
    fn read(v: Option<&str>) -> Option<Self> {
        match v.map(str::trim).filter(|v| !v.is_empty()) {
            None => Some(None),
            v => T::read(v).map(Some),
        }
    }
}

macro_rules! tables {
    ($($table:literal $list:ident $name:ident { $($field:ident : $ty:ty),* $(,)? })*) => {
        $(
            #[derive(Debug, Clone)]
            pub struct $name { $(pub $field: $ty),* }
        )*
        /// Every row of the file that this import knows, of all shops in it.
        #[derive(Debug, Default)]
        pub struct Tables { $(pub $list: Vec<$name>),* }
        impl Tables {
            /// Keep one row; `Ok(false)` for a table this import does not use.
            fn add(&mut self, table: &str, get: &dyn Fn(&str) -> Option<String>) -> std::result::Result<bool, String> {
                match table {
                    $($table => {
                        self.$list.push($name {
                            $($field: Cell::read(get(stringify!($field)).as_deref())
                                .ok_or_else(|| format!("{}.{}", $table, stringify!($field)))?),*
                        });
                        Ok(true)
                    })*
                    _ => Ok(false),
                }
            }
        }
        const KNOWN: &[&str] = &[$($table),*];
    };
}

tables! {
    "companies" companies Company {
        id: i64, name: String, currency: String, phone: Option<String>, address: Option<String>,
        tax_id: Option<String>, registration_number: Option<String>, invoice_footer: Option<String>,
        email: Option<String>, website: Option<String>, brand_color: Option<String>,
        usd_to_irr: Decimal, created_at: String,
    }
    "users" users User { id: i64, name: String }
    "categories" categories Category { id: i64, company_id: i64, name: String }
    "accounts" accounts Account {
        id: i64, company_id: i64, code: String, name: String, r#type: String, balance: Decimal,
        is_active: bool, currency: Option<String>,
    }
    "warehouses" warehouses Warehouse {
        id: i64, company_id: i64, code: String, name: String, address: Option<String>,
        is_default: bool, is_active: bool,
    }
    "products" products Product {
        id: i64, company_id: i64, sku: String, name: String, description: Option<String>,
        unit: String, cost_price: Decimal, sale_price: Decimal, tax_rate: Decimal,
        track_stock: bool, reorder_level: Decimal, is_active: bool, currency: Option<String>,
    }
    "customers" customers Customer {
        id: i64, company_id: i64, customer_code: Option<String>, name: String,
        email: Option<String>, phone: Option<String>, address: Option<String>,
        tax_id: Option<String>, credit_limit: Decimal, is_active: bool,
        approval_status: Option<String>,
    }
    "stock_levels" stock_levels Level {
        company_id: i64, product_id: i64, warehouse_id: i64, quantity: Decimal,
    }
    "stock_movements" movements Movement {
        id: i64, company_id: i64, movement_number: String, movement_date: String, r#type: String,
        product_id: i64, warehouse_id: i64, quantity: Decimal, unit_cost: Option<Decimal>,
        notes: Option<String>, invoice_id: Option<i64>, invoice_item_id: Option<i64>,
        currency: Option<String>, exchange_rate: Option<Decimal>,
    }
    "invoices" invoices Invoice {
        id: i64, company_id: i64, customer_id: Option<i64>, invoice_number: String,
        issue_date: String, due_date: Option<String>, r#type: String, status: String,
        discount: Decimal, tax: Decimal, total: Decimal, notes: Option<String>,
        currency: Option<String>, exchange_rate: Option<Decimal>,
    }
    "invoice_items" items Item {
        id: i64, invoice_id: i64, description: String, quantity: Decimal, unit_price: Decimal,
        tax_rate: Decimal, tax_amount: Decimal, total: Decimal, order: i64,
        product_id: Option<i64>, warehouse_id: Option<i64>,
    }
    "payments" payments Payment {
        id: i64, company_id: i64, invoice_id: Option<i64>, account_id: i64,
        payment_number: String, payment_date: String, r#type: String, method: String,
        amount: Decimal, notes: Option<String>, reference: Option<String>,
        currency: Option<String>, exchange_rate: Option<Decimal>,
        invoice_amount: Option<Decimal>, check_status: Option<String>,
        check_due_date: Option<String>,
    }
    "expenses" expenses Expense {
        id: i64, company_id: i64, category_id: Option<i64>, account_id: i64,
        expense_number: String, expense_date: String, description: String, amount: Decimal,
        notes: Option<String>, currency: Option<String>, exchange_rate: Option<Decimal>,
    }
    "journal_entries" journals Journal {
        id: i64, company_id: i64, entry_number: String, entry_date: String,
        description: Option<String>, status: String, exchange_rate: Option<Decimal>,
    }
    "transactions" transactions Transaction {
        id: i64, company_id: i64, journal_entry_id: Option<i64>, account_id: Option<i64>,
        customer_id: Option<i64>, r#type: String, amount: Decimal, description: Option<String>,
        currency: Option<String>,
    }
    "payment_claims" claims Claim { id: i64, company_id: i64, status: String }
}

/// A file read to its end.
#[derive(Debug, Default)]
pub struct Source {
    pub tables: Tables,
    /// Zhmeryar shows its Iranian amounts as Toman; `rial` when an export says otherwise.
    pub rial: bool,
    /// The totals Zhmeryar wrote at the end of an export (`customers`, `stock`, `accounts`).
    pub totals: Option<Value>,
    /// The shop's pictures of an export: (`logo`, `signature` or `stamp`) and a data URL.
    /// A database backup holds only file paths, so it brings none.
    pub images: Vec<(String, String)>,
}

/// Read an export (`.jsonl`, `.jsonl.gz`) or a database backup (`.sql`, `.sql.gz`).
pub fn read(bytes: &[u8]) -> Result<Source> {
    let gz = bytes.starts_with(&[0x1f, 0x8b]);
    let unpacked: Box<dyn Read> = if gz {
        Box::new(flate2::read::MultiGzDecoder::new(bytes))
    } else {
        Box::new(bytes)
    };
    let mut r = BufReader::with_capacity(1 << 16, unpacked.take(MAX_UNPACKED));
    let head = r
        .fill_buf()
        .map_err(|_| refuse("import.damaged", "the packed file does not open"))?;
    let head = String::from_utf8_lossy(&head[..head.len().min(2000)]).into_owned();
    let src = match head.trim_start_matches('\u{feff}').trim_start() {
        "" => return Err(refuse("import.empty", "the file is empty")),
        h if h.starts_with('{') => read_export(r)?,
        h => read_dump(r, h)?,
    };
    if src.tables.companies.is_empty() {
        return Err(refuse(
            "import.no_shop",
            "there is no Zhmeryar shop in this file",
        ));
    }
    Ok(src)
}

struct Keep<'a> {
    tables: &'a mut Tables,
    seen: HashMap<String, bool>,
    bad: Option<String>,
}

impl sotun_sqldump::Visitor for Keep<'_> {
    fn table(&mut self, t: &sotun_sqldump::Table) -> std::result::Result<(), sotun_sqldump::Error> {
        self.seen.insert(t.name.clone(), true);
        Ok(())
    }

    fn row(
        &mut self,
        table: &str,
        columns: &[String],
        values: Vec<sotun_sqldump::Value>,
    ) -> std::result::Result<(), sotun_sqldump::Error> {
        use sotun_sqldump::Value as V;
        let get = |name: &str| {
            let name = name.trim_start_matches("r#");
            match &values[columns.iter().position(|c| c == name)?] {
                V::Null => None,
                V::Num(s) | V::Text(s) => Some(s.clone()),
                V::Bytes(b) => Some(String::from_utf8_lossy(b).into_owned()),
            }
        };
        self.tables.add(table, &get).map(|_| ()).map_err(|at| {
            self.bad = Some(at);
            sotun_sqldump::Error::new("import.bad_value")
        })
    }
}

fn read_dump(r: impl BufRead, head: &str) -> Result<Source> {
    let mut src = Source::default();
    // Zhmeryar writes its own backups with MySQL escapes, whatever the database behind it is
    let opts = sotun_sqldump::Options {
        backslash: head.contains("-- Application:").then_some(true),
        ..Default::default()
    };
    let mut keep = Keep {
        tables: &mut src.tables,
        seen: HashMap::new(),
        bad: None,
    };
    if let Err(e) = sotun_sqldump::read(r, &opts, &mut keep) {
        return Err(match keep.bad {
            Some(at) => refuse("import.bad_value", format!("line {}: {at}", e.line)),
            None if e.code == "sqldump.not_sql" => refuse(
                "import.not_zhmeryar",
                "this is not a backup or an export of Zhmeryar",
            ),
            None => refuse("import.damaged", format!("line {}: {}", e.line, e.code)),
        });
    }
    let missing: Vec<&str> = KNOWN
        .iter()
        .copied()
        // the tables that came with later versions of Zhmeryar
        .filter(|t| !keep.seen.contains_key(*t) && *t != "payment_claims")
        .collect();
    if !missing.is_empty() {
        return Err(refuse(
            "import.incomplete",
            format!("the backup lacks: {}", missing.join(", ")),
        ));
    }
    Ok(src)
}

fn read_export(r: impl BufRead) -> Result<Source> {
    let mut src = Source::default();
    let mut counts: HashMap<String, u64> = HashMap::new();
    let mut footer = None;
    for (i, line) in r.lines().enumerate() {
        let damaged = |why: &str| refuse("import.damaged", format!("line {}: {why}", i + 1));
        let line = line.map_err(|_| damaged("the file ends too early or is damaged"))?;
        if line.trim().is_empty() {
            continue;
        }
        let mut v: Value = serde_json::from_str(line.trim_start_matches('\u{feff}'))
            .map_err(|_| damaged("this is not a line of an export"))?;
        let t = v["t"].as_str().unwrap_or("").to_string();
        if i == 0 {
            if t != "header" || v["format"] != "zhmeryar-export" {
                return Err(refuse(
                    "import.not_zhmeryar",
                    "this is not a Zhmeryar export",
                ));
            }
            if v["version"].as_u64() != Some(1) {
                return Err(refuse(
                    "import.newer_version",
                    "this export was made by a newer Zhmeryar",
                ));
            }
            src.rial = v["money_label"] == "rial";
            continue;
        }
        if t == "footer" {
            footer = Some(v["counts"].take());
            src.totals = Some(v["totals"].take());
            continue;
        }
        let row = &v["r"];
        if t == "file" {
            let text = |k: &str| row[k].as_str().unwrap_or("");
            src.images.push((
                text("use").to_string(),
                format!("data:{};base64,{}", text("mime"), text("base64")),
            ));
            *counts.entry(t).or_default() += 1;
            continue;
        }
        let get = |name: &str| match &row[name.trim_start_matches("r#")] {
            Value::Null => None,
            Value::String(s) => Some(s.clone()),
            other => Some(other.to_string()),
        };
        src.tables
            .add(&t, &get)
            .map_err(|at| refuse("import.bad_value", format!("line {}: {at}", i + 1)))?;
        *counts.entry(t).or_default() += 1;
    }
    let short = || refuse("import.cut_short", "the export has no end; make it again");
    let footer = footer.ok_or_else(short)?;
    for (t, n) in footer.as_object().ok_or_else(short)? {
        if n.as_u64() != Some(counts.get(t).copied().unwrap_or(0)) {
            return Err(refuse(
                "import.cut_short",
                format!("the export lost some of its {t}; make it again"),
            ));
        }
    }
    Ok(src)
}

//! Which models become workbooks, in which folder, and how they may be edited later.
//! Folder and file names are always English so the watcher can rely on them.

/// How the workbook may be edited (spec 6).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    /// Rows may be changed and added.
    Rw,
    /// Rows may only be appended (price histories).
    Ins,
    /// Read-only (posted documents, ledger rows, periods).
    Ro,
}

impl Mode {
    pub fn as_str(self) -> &'static str {
        match self {
            Mode::Rw => "rw",
            Mode::Ins => "ins",
            Mode::Ro => "ro",
        }
    }
}

/// One exported model.
pub struct Entry {
    pub folder: &'static str,
    pub app: &'static str,
    pub model: &'static str,
    pub stem: &'static str,
    pub mode: Mode,
}

const fn e(
    folder: &'static str,
    app: &'static str,
    model: &'static str,
    stem: &'static str,
    mode: Mode,
) -> Entry {
    Entry {
        folder,
        app,
        model,
        stem,
        mode,
    }
}

/// The export profile. Models missing from the catalog are skipped.
pub const PROFILE: &[Entry] = &[
    e("01-Contacts", "party", "party", "Parties", Mode::Rw),
    e("02-Catalog", "gold", "item", "Gold-Items", Mode::Rw),
    e("02-Catalog", "stock", "item", "Stock-Items", Mode::Rw),
    e("02-Catalog", "gold", "rate", "Gold-Rates", Mode::Ins),
    e("03-Inventory", "stock", "warehouse", "Warehouses", Mode::Rw),
    e(
        "03-Inventory",
        "stock",
        "stock_move",
        "Stock-Moves",
        Mode::Ro,
    ),
    e("04-Documents", "trade", "invoice", "Invoices", Mode::Ro),
    e(
        "04-Documents",
        "trade",
        "invoice_line",
        "Invoice-Lines",
        Mode::Ro,
    ),
    e("05-Accounting", "ledger", "account", "Accounts", Mode::Rw),
    e(
        "05-Accounting",
        "ledger",
        "journal_entry",
        "Journal-Entries",
        Mode::Ro,
    ),
    e(
        "05-Accounting",
        "ledger",
        "journal_line",
        "Journal-Lines",
        Mode::Ro,
    ),
    e("05-Accounting", "ledger", "period", "Periods", Mode::Ro),
    e(
        "06-Cash-Bank",
        "money",
        "cash_account",
        "Cash-Accounts",
        Mode::Rw,
    ),
    e("06-Cash-Bank", "money", "bank", "Banks", Mode::Rw),
    e("06-Cash-Bank", "money", "payment", "Payments", Mode::Ro),
    e("06-Cash-Bank", "money", "cheque", "Cheques", Mode::Ro),
];

/// Fields that never leave the server (secrets).
pub fn excluded(field: &str) -> bool {
    let f = field.to_ascii_lowercase();
    ["secret", "password", "token", "hash", "salt"]
        .iter()
        .any(|w| f.contains(w))
        || f == "pin"
        || f.ends_with("_pin")
        || f.starts_with("pin_")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn secrets_are_excluded() {
        assert!(excluded("notes_secret"));
        assert!(excluded("api_token"));
        assert!(excluded("pin"));
        assert!(!excluded("shipping_address"));
        assert!(!excluded("name"));
    }

    #[test]
    fn profile_paths_are_unique() {
        let mut seen = std::collections::HashSet::new();
        for p in PROFILE {
            assert!(seen.insert((p.folder, p.stem)), "dup {}", p.stem);
        }
    }
}

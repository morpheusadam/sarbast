//! Synthetic snapshot used by tests and the eval set. No real data.

use crate::resolve::*;

fn party(id: &str, name: &str, kind: &str, tail: &str, bal: i128, aliases: &[&str]) -> Party {
    let mut all = vec![name];
    all.extend_from_slice(aliases);
    Party {
        id: id.into(),
        name: name.into(),
        kind: kind.into(),
        phone_tail: tail.into(),
        balance_minor: bal,
        folds: folds_of(&all),
    }
}
fn item(id: &str, name: &str, unit: &str, price: i128, aliases: &[&str]) -> Item {
    let mut all = vec![name];
    all.extend_from_slice(aliases);
    Item {
        id: id.into(),
        name: name.into(),
        code: id.into(),
        unit: unit.into(),
        sale_price_minor: price,
        folds: folds_of(&all),
    }
}

pub fn snapshot() -> Snapshot {
    Snapshot {
        parties: vec![
            party(
                "p-ali",
                "Ali Ahmadi",
                "customer",
                "1111",
                5_000_000,
                &["علی احمدی", "علي أحمدي", "ئەلی ئەحمەدی", "ali ahmadi"],
            ),
            party(
                "p-sara",
                "Sara Karimi",
                "customer",
                "2222",
                0,
                &["سارا کریمی", "سارة كريمي", "sara karimi"],
            ),
            party(
                "p-hawre",
                "Hawre Bakr",
                "customer",
                "3333",
                0,
                &["هاوڕێ بەکر", "هاوري بكر", "hawre bakr", "هاوری بکر"],
            ),
            party(
                "p-layla",
                "Layla Nasser",
                "customer",
                "4444",
                -2_000_000,
                &["لیلا ناصر", "ليلى ناصر", "لەیلا ناسر", "layla nasser"],
            ),
            party(
                "p-omar",
                "Omar Haddad",
                "supplier",
                "5555",
                0,
                &["عمر حداد", "omar haddad"],
            ),
            party(
                "p-elif",
                "Elif Demir",
                "customer",
                "6666",
                0,
                &["elif demir"],
            ),
            party(
                "p-marc",
                "Marc Dupont",
                "supplier",
                "7777",
                0,
                &["marc dupont"],
            ),
        ],
        items: vec![
            item(
                "ring-18k",
                "Ring 18k",
                "piece",
                100_000_000,
                &[
                    "انگشتر ۱۸ عیار",
                    "انگشتر",
                    "ئەنگوستیلە ١٨ عەیار",
                    "ئەنگوستیلە",
                    "ring 18k",
                    "ring",
                ],
            ),
            item(
                "chain-22k",
                "Chain 22k",
                "piece",
                150_000_000,
                &[
                    "chaîne 22 carats",
                    "chaînes 22 carats",
                    "chaine",
                    "chaînes",
                    "chain 22k",
                    "chain",
                ],
            ),
            item(
                "rice-10kg",
                "Rice 10kg",
                "bag",
                300_000,
                &["رز", "أكياس رز", "برنج", "rice", "rice-10kg", "rice 10kg"],
            ),
            item(
                "tea-box",
                "Tea box",
                "box",
                800_000,
                &[
                    "tea box",
                    "tea",
                    "boxes of tea",
                    "çay kutusu",
                    "çay",
                    "تی باکس",
                ],
            ),
        ],
        accounts: vec![
            Account {
                id: "a-cash".into(),
                name: "Cash".into(),
                kind: "cash".into(),
                folds: folds_of(&["Cash", "صندوق", "نقد"]),
            },
            Account {
                id: "a-bank".into(),
                name: "Bank".into(),
                kind: "bank".into(),
                folds: folds_of(&["Bank", "بانک"]),
            },
            Account {
                id: "a-elec".into(),
                name: "Electricity".into(),
                kind: "expense".into(),
                folds: folds_of(&["Electricity", "برق"]),
            },
        ],
    }
}

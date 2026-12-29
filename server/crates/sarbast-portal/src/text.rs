//! The page's words in the six languages of the app (`text.tsv`: key | en | fa | ckb | ar | fr |
//! tr), and how it writes numbers and dates.

use std::collections::HashMap;
use std::sync::LazyLock;

pub(crate) const LANGS: [(&str, &str); 6] = [
    ("fa", "فارسی"),
    ("en", "English"),
    ("ckb", "کوردی"),
    ("ar", "العربية"),
    ("fr", "Français"),
    ("tr", "Türkçe"),
];
const COLUMNS: [&str; 6] = ["en", "fa", "ckb", "ar", "fr", "tr"];

static TABLE: LazyLock<HashMap<&'static str, Vec<&'static str>>> = LazyLock::new(|| {
    include_str!("text.tsv")
        .lines()
        .filter_map(|l| l.split_once(" | "))
        .map(|(k, rest)| (k, rest.split(" | ").collect()))
        .collect()
});

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Lang(pub &'static str);

impl Lang {
    /// Persian unless the address asks for another of the six.
    pub fn from_query(query: Option<&str>) -> Lang {
        let asked = query
            .into_iter()
            .flat_map(|q| q.split('&'))
            .find_map(|p| p.strip_prefix("l="));
        Lang(
            LANGS
                .iter()
                .map(|(c, _)| *c)
                .find(|c| Some(*c) == asked)
                .unwrap_or("fa"),
        )
    }

    pub fn rtl(self) -> bool {
        matches!(self.0, "fa" | "ar" | "ckb")
    }

    /// The words of a key; the key itself when it is unknown.
    pub fn t(self, key: &str) -> String {
        let col = COLUMNS.iter().position(|c| *c == self.0).unwrap_or(1);
        TABLE
            .get(key)
            .and_then(|row| row.get(col))
            .map_or_else(|| key.to_string(), |s| (*s).to_string())
    }

    pub fn with(self, key: &str, name: &str, value: &str) -> String {
        self.t(key).replace(&format!("{{{name}}}"), value)
    }

    /// Latin digits in this language's own.
    pub fn digits(self, s: &str) -> String {
        let zero = match self.0 {
            "fa" => '۰',
            "ar" | "ckb" => '٠',
            _ => return s.to_string(),
        };
        s.chars()
            .map(|c| match c.to_digit(10) {
                Some(d) if c.is_ascii_digit() => char::from_u32(zero as u32 + d).unwrap_or(c),
                _ => c,
            })
            .collect()
    }

    /// Minor units as a grouped number.
    pub fn number(self, minor: i128, scale: u32) -> String {
        let abs = minor.unsigned_abs();
        let p = 10u128.pow(scale);
        let whole = (abs / p).to_string();
        let mut out = String::new();
        if minor < 0 {
            out.push('−');
        }
        let group = if matches!(self.0, "fa" | "ar" | "ckb") {
            '٬'
        } else {
            ','
        };
        for (i, c) in whole.chars().enumerate() {
            if i > 0 && (whole.len() - i).is_multiple_of(3) {
                out.push(group);
            }
            out.push(c);
        }
        let part = abs % p;
        if part != 0 {
            let point = if group == '٬' { '٫' } else { '.' };
            out.push(point);
            out.push_str(&format!("{part:0width$}", width = scale as usize));
        }
        self.digits(&out)
    }

    pub fn unit(self, code: &str) -> String {
        let key = format!("u_{code}");
        let name = self.t(&key);
        if name == key { code.to_string() } else { name }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_key_has_all_six_languages() {
        for (key, row) in TABLE.iter() {
            assert_eq!(row.len(), 6, "{key}");
            assert!(row.iter().all(|s| !s.trim().is_empty()), "{key}");
        }
        assert_eq!(
            TABLE.len(),
            include_str!("text.tsv")
                .lines()
                .filter(|l| !l.is_empty())
                .count()
        );
    }

    #[test]
    fn numbers() {
        assert_eq!(Lang("fa").number(2_400_000, 0), "۲٬۴۰۰٬۰۰۰");
        assert_eq!(Lang("en").number(-125_050, 2), "−1,250.50");
        assert_eq!(Lang("en").number(100, 2), "1");
    }

    #[test]
    fn language_from_the_address() {
        assert_eq!(Lang::from_query(None).0, "fa");
        assert_eq!(Lang::from_query(Some("done=1&l=ckb")).0, "ckb");
        assert_eq!(Lang::from_query(Some("l=xx")).0, "fa");
    }
}

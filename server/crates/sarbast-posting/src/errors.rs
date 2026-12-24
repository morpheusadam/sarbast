//! The fixed set of Sarbast error codes (SB-14). The HTTP problem document carries the code in its
//! `code` member; named parameters travel in `errors[]` with the path `/params/<key>` and the
//! value as the message. The UI maps `error.<code>` to a translated sentence.

use sotun_types::{Error, FieldError};

/// Every error code a Sarbast capability may return. Do not add codes without extending the UI
/// i18n keys (`core.error.<code>`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Code {
    EntryUnbalanced,
    PeriodClosed,
    ModuleDisabled,
    NotImplemented,
    StaleVersion,
    InsufficientStock,
    DocumentPosted,
    DuplicateNumber,
    AuthRequired,
    Forbidden,
    Validation,
    NotFound,
    OverAllocation,
    BadTransition,
    RateMissing,
    AccountNotPostable,
    /// The rate in force is older than the company allows (409, a blocking confirm: retry with
    /// `accept_stale: true` after the user accepted it, or set a fresh rate).
    RateStale,
}

impl Code {
    /// All codes, in the order of SB-14.
    pub const ALL: [Code; 17] = [
        Code::EntryUnbalanced,
        Code::PeriodClosed,
        Code::ModuleDisabled,
        Code::NotImplemented,
        Code::StaleVersion,
        Code::InsufficientStock,
        Code::DocumentPosted,
        Code::DuplicateNumber,
        Code::AuthRequired,
        Code::Forbidden,
        Code::Validation,
        Code::NotFound,
        Code::OverAllocation,
        Code::BadTransition,
        Code::RateMissing,
        Code::AccountNotPostable,
        Code::RateStale,
    ];

    /// The wire string (snake_case), equal to the envelope `code`.
    pub fn as_str(self) -> &'static str {
        match self {
            Code::EntryUnbalanced => "entry_unbalanced",
            Code::PeriodClosed => "period_closed",
            Code::ModuleDisabled => "module_disabled",
            Code::NotImplemented => "not_implemented",
            Code::StaleVersion => "stale_version",
            Code::InsufficientStock => "insufficient_stock",
            Code::DocumentPosted => "document_posted",
            Code::DuplicateNumber => "duplicate_number",
            Code::AuthRequired => "auth_required",
            Code::Forbidden => "forbidden",
            Code::Validation => "validation",
            Code::NotFound => "not_found",
            Code::OverAllocation => "over_allocation",
            Code::BadTransition => "bad_transition",
            Code::RateMissing => "rate_missing",
            Code::AccountNotPostable => "account_not_postable",
            Code::RateStale => "rate_stale",
        }
    }

    /// Parse a wire string.
    pub fn parse(s: &str) -> Option<Code> {
        Code::ALL.into_iter().find(|c| c.as_str() == s)
    }

    /// HTTP status of the code.
    pub fn status(self) -> u16 {
        match self {
            Code::AuthRequired => 401,
            Code::Forbidden | Code::ModuleDisabled => 403,
            Code::NotFound => 404,
            Code::PeriodClosed
            | Code::StaleVersion
            | Code::InsufficientStock
            | Code::DocumentPosted
            | Code::DuplicateNumber
            | Code::RateStale
            | Code::BadTransition => 409,
            Code::EntryUnbalanced
            | Code::Validation
            | Code::OverAllocation
            | Code::RateMissing
            | Code::AccountNotPostable => 422,
            Code::NotImplemented => 501,
        }
    }

    /// An error with this code and no detail.
    pub fn error(self) -> Error {
        Error::new(self.status(), self.as_str())
    }

    /// An error with a human detail (English, for logs) and named parameters for the UI.
    pub fn with(self, detail: impl Into<String>, params: &[(&str, String)]) -> Error {
        let mut e = self.error().detail(detail);
        e.errors = params
            .iter()
            .map(|(k, v)| FieldError::new(format!("/params/{k}"), self.as_str(), v.clone()))
            .collect();
        e
    }
}

impl From<Code> for Error {
    fn from(c: Code) -> Self {
        c.error()
    }
}

/// Map a store error to the Sarbast set: 404 becomes `not_found`, a version conflict becomes
/// `stale_version`. Everything else passes through unchanged.
pub fn map_store(e: Error) -> Error {
    if e.code == "record.version_conflict" {
        let mut m = Code::StaleVersion.error();
        m.detail = e.detail;
        return m;
    }
    if e.status == 404 && e.code.starts_with("record.") {
        let mut m = Code::NotFound.error();
        m.detail = e.detail;
        return m;
    }
    e
}

/// The `/params/<key>` values of an error, for tests and adapters.
pub fn params_of(e: &Error) -> Vec<(String, String)> {
    e.errors
        .iter()
        .filter_map(|f| {
            f.path
                .strip_prefix("/params/")
                .map(|k| (k.to_string(), f.message.clone()))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_are_unique_and_roundtrip() {
        let mut seen = std::collections::HashSet::new();
        for c in Code::ALL {
            assert!(seen.insert(c.as_str()));
            assert_eq!(Code::parse(c.as_str()), Some(c));
            let e: Error = c.into();
            assert_eq!(e.code, c.as_str());
            assert_eq!(e.status, c.status());
        }
        assert_eq!(seen.len(), 17);
    }

    #[test]
    fn params_use_the_params_path() {
        let e =
            Code::EntryUnbalanced.with("off by 5", &[("unit", "IQD".into()), ("diff", "5".into())]);
        assert_eq!(e.errors[0].path, "/params/unit");
        assert_eq!(
            params_of(&e),
            vec![("unit".into(), "IQD".into()), ("diff".into(), "5".into())]
        );
    }
}

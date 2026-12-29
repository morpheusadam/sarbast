//! # sarbast-posting
//!
//! The shared kernel every Sarbast area uses (docs/DECISIONS.md SB-08, SB-10, SB-13, SB-14, SB-18):
//!
//! - [`num`]: the one rounding kernel (`div_round`, `allocate`).
//! - [`errors`]: the fixed error-code set and its mapping to `sotun_types::Error`.
//! - [`posting`]: `post` and `reverse`, the only way to write journal entries and lines.
//! - [`numbering`]: gap-free document numbers from `setup.number_series`.
//! - [`modules`]: the `setup.module_flag` switch.
//! - [`sql`]: tenant table names and read-only SQL transactions.
//! - [`records`]: typed writers for the anchor models whose fields only Rust may set.
//! - [`st`]: small store helpers (find, get, create, update with internal access).
//! - [`keys`]: system account keys.
//!
//! See `README.md` in this crate for exact signatures and examples.

pub mod clock;
pub mod errors;
pub mod fx;
pub mod inventory;
pub mod jalali;
pub mod keys;
pub mod limits;
pub mod modules;
/// The rounding kernel lives in Sotun.
pub use sotun_money as num;
pub mod numbering;
pub mod party_use;
pub mod posting;
pub mod providers;
pub mod records;
pub mod shop_roles;
pub mod sql;
pub mod st;
pub mod strict;
pub mod tax;

pub use errors::Code;
pub use num::{Mode, allocate, div_round};
pub use posting::{
    AccountRef, CLOSING, DocRate, EntryDraft, Leg, LineDraft, PostedEntry, PostedLine, approve,
    archived_error, closed_period_code, last_locked_day, locked_through, post, post_numbered,
    post_year_end, reject, reversal_day, reverse, set_archived,
};

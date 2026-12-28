//! The version of the gold formulas (wage, tax, fine weight, profit) in force.
//!
//! Every new gold document that stores computed values also stores this id in its
//! `formula_version` field, so a later change of a formula can never be mistaken for the one the
//! stored numbers were made with. Old rows keep `formula_version` empty (NULL = made before
//! versioning) and are never recomputed or rewritten.

use serde_json::{Value, json};

/// The id of the formula set the code implements now. Bump it in the same change that alters any
/// formula in this crate.
pub const FORMULA_VERSION: &str = "gold.formulas.v1";

/// Put the current formula id on a document record that is about to be saved.
pub fn stamp(rec: &mut Value) {
    if let Some(o) = rec.as_object_mut() {
        o.insert("formula_version".into(), json!(FORMULA_VERSION));
    }
}

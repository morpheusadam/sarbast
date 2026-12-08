//! Typed writers for the anchor models whose state and totals only Rust may set.
//!
//! Those models mark fields `readonly` (document `state`, computed totals, the `journal_entry`
//! link, item `cost_minor`). The HTTP doors cannot write them; code calling through here can,
//! because it names exactly which readonly fields it writes (`engine_fields`).
//!
//! ```ignore
//! use sarbast_posting::records::{self, INVOICE};
//! let inv = records::create(&ctx, &INVOICE, st::rec(json!({"kind": "sale", ...}))).await?;
//! records::update(&ctx, &INVOICE, id, version, st::rec(json!({"state": "posted"}))).await?;
//! ```

use serde_json::Value;
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::st;

/// A model and the readonly fields Rust code may write on it.
#[derive(Debug, Clone, Copy)]
pub struct Model {
    pub app: &'static str,
    pub model: &'static str,
    pub engine_fields: &'static [&'static str],
}

pub const INVOICE: Model = Model {
    app: "trade",
    model: "invoice",
    engine_fields: &[
        "state",
        "subtotal_minor",
        "discount_minor",
        "tax_minor",
        "rounding_minor",
        "total_minor",
        "paid_minor",
        "journal_entry",
    ],
};

pub const INVOICE_LINE: Model = Model {
    app: "trade",
    model: "invoice_line",
    engine_fields: &["line_total_minor"],
};

pub const STOCK_MOVE: Model = Model {
    app: "stock",
    model: "stock_move",
    engine_fields: &["state"],
};

pub const STOCK_ITEM: Model = Model {
    app: "stock",
    model: "item",
    engine_fields: &["cost_minor"],
};

pub const PAYMENT: Model = Model {
    app: "money",
    model: "payment",
    engine_fields: &["state", "journal_entry"],
};

impl Model {
    /// `app.model`.
    pub fn label(&self) -> String {
        format!("{}.{}", self.app, self.model)
    }
}

/// Create a record, allowed to set this model's readonly fields.
pub async fn create(ctx: &Ctx, m: &Model, r: Record) -> Result<Record> {
    st::create(ctx, m.app, m.model, &r, m.engine_fields).await
}

/// Patch a record at the version the caller read, allowed to set this model's readonly fields.
pub async fn update(ctx: &Ctx, m: &Model, id: Uuid, version: i64, patch: Record) -> Result<Record> {
    st::update(ctx, m.app, m.model, id, version, &patch, m.engine_fields).await
}

/// Read one record.
pub async fn get(ctx: &Ctx, m: &Model, id: Uuid) -> Result<Record> {
    st::get(ctx, m.app, m.model, id).await
}

/// Every record matching a filter.
pub async fn list(
    ctx: &Ctx,
    m: &Model,
    filter: Option<Value>,
    sort: &[&str],
) -> Result<Vec<Record>> {
    st::list_all(ctx, m.app, m.model, filter, sort).await
}

/// Patch with a fresh read: load, apply `f` to the record, write it back; retry on a moved
/// version up to five times.
pub async fn modify<F>(ctx: &Ctx, m: &Model, id: Uuid, mut f: F) -> Result<Record>
where
    F: FnMut(&Record) -> Record,
{
    let mut tries = 0;
    loop {
        let cur = get(ctx, m, id).await?;
        let patch = f(&cur);
        match update(ctx, m, id, st::version_of(&cur), patch).await {
            Err(e) if st::is_stale(&e) && tries < 5 => tries += 1,
            other => return other,
        }
    }
}

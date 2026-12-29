//! Small helpers over the Sotun record store, so area code does not repeat the plumbing.
//!
//! All writes here use `Door::Internal` access: they bypass the HTTP authorisation layer, which
//! is how Rust-only models (journal entries and lines, posted documents) are written. The tenant
//! always comes from `ctx.principal`, so a call can never leave its workspace.

use std::sync::Arc;

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use serde_json::Value;
use sotun_kernel::Ctx;
use sotun_model::Filter;
use sotun_store::{Access, ModelRef, Query, Record, StoreHandle};
use sotun_types::{Door, Error, Result};
use uuid::Uuid;

use crate::errors::{Code, map_store};

/// The record store of this kernel.
pub fn store(ctx: &Ctx) -> Result<Arc<StoreHandle>> {
    ctx.resource::<StoreHandle>()
}

/// `ModelRef` shorthand.
pub fn model(app: &str, model: &str) -> ModelRef {
    ModelRef::new(app, model)
}

/// Internal access. `engine_fields` are the readonly fields this call may write.
pub fn access(ctx: &Ctx, engine_fields: &[&str]) -> Access {
    let mut a = Access::new(Door::Internal);
    a.request_id = Some(ctx.request_id.clone());
    a.engine_fields = engine_fields.iter().map(|s| s.to_string()).collect();
    a
}

/// Parse a filter written as JSON (`{field: value}`, `{field: {op: value}}`, `{or: [..]}`, ...).
pub fn filter(v: Value) -> Result<Filter> {
    Filter::from_value(&v).map_err(|m| Code::Validation.with(format!("bad filter: {m}"), &[]))
}

/// A JSON object as a record. Anything that is not an object gives an empty record.
pub fn rec(v: Value) -> Record {
    match v {
        Value::Object(m) => m,
        _ => Record::new(),
    }
}

/// One page of records (up to 200).
pub async fn list(
    ctx: &Ctx,
    app: &str,
    m: &str,
    f: Option<Value>,
    sort: &[&str],
    limit: u32,
) -> Result<Vec<Record>> {
    let q = Query {
        filter: f.map(filter).transpose()?,
        sort: sort.iter().map(|s| s.to_string()).collect(),
        limit: Some(limit),
        ..Query::default()
    };
    let page = store(ctx)?
        .list(&ctx.principal, &model(app, m), &q, &access(ctx, &[]))
        .await
        .map_err(map_store)?;
    Ok(page.items)
}

/// Every record matching the filter, following the cursor.
pub async fn list_all(
    ctx: &Ctx,
    app: &str,
    m: &str,
    f: Option<Value>,
    sort: &[&str],
) -> Result<Vec<Record>> {
    let st = store(ctx)?;
    let mr = model(app, m);
    let acc = access(ctx, &[]);
    let fl = f.map(filter).transpose()?;
    let mut out = Vec::new();
    let mut cursor: Option<String> = None;
    loop {
        let q = Query {
            filter: fl.clone(),
            sort: sort.iter().map(|s| s.to_string()).collect(),
            limit: Some(sotun_store::MAX_LIMIT),
            cursor: cursor.take(),
            ..Query::default()
        };
        let page = st
            .list(&ctx.principal, &mr, &q, &acc)
            .await
            .map_err(map_store)?;
        out.extend(page.items);
        match page.next_cursor {
            Some(c) => cursor = Some(c),
            None => break,
        }
    }
    Ok(out)
}

/// One chunk of an `in` filter: one page, well within the 500 values the store accepts.
const IN_CHUNK: usize = 200;

/// Every record whose `field` is one of `values`, however many there are: they are asked for in
/// chunks the store accepts.
pub async fn list_in(
    ctx: &Ctx,
    app: &str,
    m: &str,
    field: &str,
    mut values: Vec<String>,
) -> Result<Vec<Record>> {
    values.sort_unstable();
    values.dedup();
    let mut out = Vec::new();
    for chunk in values.chunks(IN_CHUNK) {
        let mut f = serde_json::Map::new();
        f.insert(field.to_string(), serde_json::json!({ "in": chunk }));
        out.extend(list_all(ctx, app, m, Some(Value::Object(f)), &[]).await?);
    }
    Ok(out)
}

/// The records with these ids.
pub async fn by_ids(ctx: &Ctx, app: &str, m: &str, ids: &[Uuid]) -> Result<Vec<Record>> {
    list_in(ctx, app, m, "id", ids.iter().map(Uuid::to_string).collect()).await
}

/// The first record matching the filter, if any.
pub async fn find_one(ctx: &Ctx, app: &str, m: &str, f: Value) -> Result<Option<Record>> {
    Ok(list(ctx, app, m, Some(f), &[], 1).await?.into_iter().next())
}

/// One record by id. A missing record is `not_found`.
pub async fn get(ctx: &Ctx, app: &str, m: &str, id: Uuid) -> Result<Record> {
    store(ctx)?
        .get(&ctx.principal, &model(app, m), id, &access(ctx, &[]))
        .await
        .map_err(map_store)
}

/// Create a record. `engine_fields` lists readonly fields the record sets.
pub async fn create(
    ctx: &Ctx,
    app: &str,
    m: &str,
    r: &Record,
    engine_fields: &[&str],
) -> Result<Record> {
    store(ctx)?
        .create(
            &ctx.principal,
            &model(app, m),
            r,
            &access(ctx, engine_fields),
        )
        .await
}

/// Patch a record at the version the caller read. A moved version is `stale_version`.
pub async fn update(
    ctx: &Ctx,
    app: &str,
    m: &str,
    id: Uuid,
    version: i64,
    patch: &Record,
    engine_fields: &[&str],
) -> Result<Record> {
    store(ctx)?
        .update(
            &ctx.principal,
            &model(app, m),
            id,
            version,
            patch,
            &access(ctx, engine_fields),
        )
        .await
        .map_err(map_store)
}

/// True for the error `update` returns when the version moved (also for raw store errors).
pub fn is_stale(e: &Error) -> bool {
    e.code == "stale_version" || e.code == "record.version_conflict"
}

/// Add `by` to an int field atomically (the Sotun counter) and return the record after the write.
pub async fn increment(
    ctx: &Ctx,
    app: &str,
    m: &str,
    id: Uuid,
    field: &str,
    by: i64,
) -> Result<Record> {
    store(ctx)?
        .increment(
            &ctx.principal,
            &model(app, m),
            id,
            field,
            by,
            &access(ctx, &[]),
        )
        .await
        .map_err(map_store)
}

/// True for a unique-constraint conflict from `create`.
pub fn is_duplicate(e: &Error) -> bool {
    e.code == "conflict.duplicate"
}

/// The `id` of a record.
pub fn id_of(r: &Record) -> Result<Uuid> {
    r.get("id")
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(Error::internal)
}

/// Delete (archive, when the model archives) a record at the version the caller read. The caller
/// checks references first: archiving does not run the `on_delete` rules.
pub async fn delete(ctx: &Ctx, app: &str, m: &str, id: Uuid, version: i64) -> Result<()> {
    store(ctx)?
        .delete(
            &ctx.principal,
            &model(app, m),
            id,
            version,
            &access(ctx, &[]),
        )
        .await
        .map_err(map_store)?;
    Ok(())
}

/// The optimistic-lock `version` of a record.
pub fn version_of(r: &Record) -> i64 {
    r.get("version").and_then(Value::as_i64).unwrap_or(0)
}

/// A string field.
pub fn str_of<'a>(r: &'a Record, k: &str) -> Option<&'a str> {
    r.get(k).and_then(Value::as_str)
}

/// A boolean field (missing = false).
pub fn bool_of(r: &Record, k: &str) -> bool {
    r.get(k).and_then(Value::as_bool).unwrap_or(false)
}

/// A uuid-valued field (a reference).
pub fn uuid_of(r: &Record, k: &str) -> Option<Uuid> {
    str_of(r, k).and_then(|s| Uuid::parse_str(s).ok())
}

/// An integer field.
pub fn int_of(r: &Record, k: &str) -> Option<i64> {
    match r.get(k)? {
        Value::Number(n) => n.as_i64(),
        Value::String(s) => s.parse().ok(),
        _ => None,
    }
}

/// A minor-unit amount (decimal with scale 0, delivered as a string).
pub fn minor_of(r: &Record, k: &str) -> i128 {
    match r.get(k) {
        Some(Value::String(s)) => s
            .parse::<Decimal>()
            .ok()
            .and_then(|d| d.trunc().to_i128())
            .unwrap_or(0),
        Some(Value::Number(n)) => n.as_i64().map(i128::from).unwrap_or(0),
        _ => 0,
    }
}

/// Strict form of [`minor_of`]: a missing, non-integer or unparsable amount is an error instead of
/// a silent zero. Money read back from the ledger must never be guessed.
pub fn minor_checked(r: &Record, k: &str) -> Result<i128> {
    let bad = Error::internal;
    match r.get(k) {
        Some(Value::String(s)) => {
            let d = s.parse::<Decimal>().map_err(|_| bad())?;
            if d.fract() != Decimal::ZERO {
                return Err(bad());
            }
            d.to_i128().ok_or_else(bad)
        }
        Some(Value::Number(n)) => n.as_i64().map(i128::from).ok_or_else(bad),
        _ => Err(bad()),
    }
}

/// The wire form of a minor-unit amount.
pub fn minor_json(n: i128) -> Value {
    Value::String(n.to_string())
}

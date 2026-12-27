//! Manual ingest, review, apply and undo of an edited workbook (spec 4.1, 4.7 to 4.11).
//!
//! Nothing here writes to a model table directly. A changeset is stored append-only
//! (`xs_changeset`, `xs_change`); apply runs the model's own capabilities inside ONE unit of work
//! with the caller's rights; undo writes compensating changes. Every step leaves an `xs_run`
//! (source `excel`) and per-record `xs_op` rows.
use std::collections::HashMap;

use base64::Engine as _;
use serde_json::{Map, Value, json};
use sotun_kernel::Ctx;
use sotun_mcp::AppCatalog;
use sotun_store::Record;
use sotun_types::{Error, Result};
use uuid::Uuid;

use crate::classify::{self, MAX_CHANGED, canon};
use crate::export::vals_hash;
use crate::read;
use sarbast_posting::errors::Code;
use sarbast_posting::st;

fn bad(msg: &str) -> Error {
    Code::Validation.with(msg, &[])
}

fn now_nanos() -> i128 {
    time::OffsetDateTime::now_utc().unix_timestamp_nanos()
}

fn at_of(n: i128) -> String {
    format!("{n:020}")
}

fn iso_now() -> String {
    time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default()
}

fn split_model(m: &str) -> Option<(&str, &str)> {
    m.split_once('.')
}

fn err_messages(e: &Error) -> Vec<String> {
    if e.errors.is_empty() {
        vec![match &e.detail {
            Some(d) => format!("{}:{d}", e.code),
            None => e.code.clone(),
        }]
    } else {
        e.errors
            .iter()
            .map(|f| format!("{}:{}", f.path, f.code))
            .collect()
    }
}

/// Run a capability for real and roll it back, so validation, rights and unique keys are checked
/// without leaving anything behind. Empty list = it would succeed.
async fn dry(ctx: &Ctx, cap: &str, input: Value) -> Vec<String> {
    let r: Result<()> = sotun_engine::unit(ctx, async {
        ctx.kernel().execute(ctx.clone(), cap, input).await?;
        Err(Error::new(418, "dry_run_ok"))
    })
    .await;
    match r {
        Err(e) if e.code == "dry_run_ok" => vec![],
        Err(e) => err_messages(&e),
        Ok(()) => vec![],
    }
}

fn id_in(out: &Value) -> Option<String> {
    out.get("id")
        .or_else(|| out.pointer("/record/id"))
        .and_then(Value::as_str)
        .map(String::from)
}

fn sorted_by_at(mut v: Vec<Record>) -> Vec<Record> {
    v.sort_by(|a, b| {
        st::str_of(a, "at")
            .unwrap_or("")
            .cmp(st::str_of(b, "at").unwrap_or(""))
    });
    v
}

async fn runs_of(ctx: &Ctx, cs: &str) -> Result<Vec<Record>> {
    Ok(sorted_by_at(
        st::list_all(
            ctx,
            "excel",
            "xs_run",
            Some(json!({ "changeset_id": cs })),
            &[],
        )
        .await?,
    ))
}

/// staged, applied, undone, discarded or superseded: derived from the last event.
fn state_of(runs: &[Record]) -> &'static str {
    match runs.last().and_then(|r| st::str_of(r, "kind")) {
        None => "staged",
        Some("apply") => "applied",
        Some("undo") => "undone",
        Some("discard") => "discarded",
        _ => "superseded",
    }
}

fn changeset_json(cs: &Record, state: &str) -> Value {
    json!({
        "id": cs.get("id"), "workbook_id": cs.get("workbook_id"), "generation": cs.get("generation"),
        "model": cs.get("model"), "rel_path": cs.get("rel_path"), "file_name": cs.get("file_name"),
        "ingested_at": cs.get("ingested_at"), "counts": cs.get("counts"), "warnings": cs.get("warnings"),
        "mass_removal": cs.get("mass_removal"), "source": cs.get("source"), "state": state,
    })
}

fn change_json(c: &Record) -> Value {
    json!({
        "id": c.get("id"), "kind": c.get("kind"), "row_no": c.get("row_no"), "record_id": c.get("record_id"),
        "label": c.get("row_label"), "base_ver": c.get("base_ver"), "app_ver": c.get("app_ver"),
        "fields": c.get("fields"), "messages": c.get("messages"), "selected": c.get("selected"),
    })
}

fn as_uuid(input: &Value, key: &str) -> Result<Uuid> {
    input
        .get(key)
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| bad(&format!("excel.bad_{key}")))
}

/// The review payload of one changeset.
pub async fn get(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = as_uuid(input, "changeset_id")?;
    let cs = st::get(ctx, "excel", "xs_changeset", id).await?;
    let runs = runs_of(ctx, &id.to_string()).await?;
    let mut changes = st::list_all(
        ctx,
        "excel",
        "xs_change",
        Some(json!({ "changeset_id": id.to_string() })),
        &[],
    )
    .await?;
    changes.sort_by_key(|c| {
        (
            c.get("row_no").and_then(Value::as_i64).unwrap_or(0),
            st::str_of(c, "record_id").unwrap_or("").to_string(),
        )
    });
    let last = runs
        .last()
        .map(|r| json!({ "kind": r.get("kind"), "at": r.get("at"), "counts": r.get("counts") }));
    Ok(json!({
        "changeset": changeset_json(&cs, state_of(&runs)),
        "changes": changes.iter().map(change_json).collect::<Vec<_>>(),
        "last_run": last,
    }))
}

/// The newest changesets, with their state.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let mut all = st::list_all(ctx, "excel", "xs_changeset", None, &[]).await?;
    all.sort_by(|a, b| {
        st::str_of(b, "ingested_at")
            .unwrap_or("")
            .cmp(st::str_of(a, "ingested_at").unwrap_or(""))
    });
    all.truncate(30);
    let mut out = Vec::new();
    for cs in &all {
        let id = st::id_of(cs)?.to_string();
        let runs = runs_of(ctx, &id).await?;
        out.push(changeset_json(cs, state_of(&runs)));
    }
    Ok(json!({ "changesets": out }))
}

/// Read, classify and store a workbook. Nothing in the books changes.
pub async fn run(ctx: &Ctx, input: &Value) -> Result<Value> {
    let b64 = input
        .get("bytes_b64")
        .and_then(Value::as_str)
        .ok_or_else(|| bad("excel.bytes_required"))?;
    if b64.len() > read::MAX_BYTES / 3 * 4 + 8 {
        return Err(bad("excel.file_too_large"));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64.trim())
        .map_err(|_| bad("excel.bad_base64"))?;
    let sheet = read::read(&bytes)?;
    let meta = |k: &str| sheet.meta.get(k).map(String::as_str).unwrap_or("");
    let mine = ctx.principal.tenant_id.map(|t| t.to_string());
    if let Some(m) = &mine
        && m != meta("tenant_id")
    {
        return Err(bad("excel.wrong_company"));
    }
    if meta("mode") == "ro" {
        return Err(bad("excel.read_only_workbook"));
    }
    let generation: i64 = meta("generation")
        .parse()
        .map_err(|_| bad("excel.bad_generation"))?;
    let wb = st::find_one(
        ctx,
        "excel",
        "xs_workbook",
        json!({ "workbook_id": meta("workbook_id"), "generation": generation }),
    )
    .await?
    .filter(|w| {
        st::str_of(w, "export_key") == Some(meta("export_id"))
            && st::str_of(w, "model") == Some(meta("model"))
    })
    .ok_or_else(|| bad("excel.unknown_workbook"))?;
    let model_path = meta("model").to_string();
    let (app, model) = split_model(&model_path).ok_or_else(|| bad("excel.bad_model"))?;
    let cat = ctx.resource::<AppCatalog>()?;
    let def = cat
        .0
        .iter()
        .find(|a| a.app == app)
        .and_then(|a| a.models.get(model))
        .ok_or_else(|| bad("excel.unknown_model"))?
        .clone();
    let mode = st::str_of(&wb, "mode").unwrap_or("rw").to_string();
    let unit_scale = st::int_of(&wb, "unit_scale").unwrap_or(2).clamp(0, 8) as u8;
    let bases = st::list_all(
        ctx,
        "excel",
        "xs_base_row",
        Some(json!({ "workbook_id": meta("workbook_id"), "generation": generation })),
        &[],
    )
    .await?;
    let built = classify::build(
        ctx,
        &cat,
        &def,
        app,
        model,
        &sheet,
        &bases,
        &mode,
        meta("calendar") == "jalali",
        unit_scale,
        if meta("locale").is_empty() {
            "en"
        } else {
            meta("locale")
        },
    )
    .await?;
    let mut changes = built.changes;
    if changes.iter().filter(|c| c.kind != "remove").count() > MAX_CHANGED {
        return Err(bad("excel.too_many_changes"));
    }
    // Dry-run what would be applied by default, so errors show up on the review screen.
    let party = classify::is_party(app, model);
    for c in changes.iter_mut().filter(|c| {
        matches!(c.kind, "update" | "insert" | "restore") || (party && c.kind == "remove")
    }) {
        let (cap, inp) = if c.kind == "insert" {
            insert_call(app, model, &insert_fields(&c.fields))
        } else if matches!(c.kind, "remove" | "restore") {
            // archive / restore of a party: the party book's own command, so an open balance is
            // refused here, on the review row, and not only at apply
            let Some(cur) = (match Uuid::parse_str(&c.record_id) {
                Ok(u) => st::get(ctx, app, model, u).await.ok(),
                Err(_) => None,
            }) else {
                continue;
            };
            active_call(&c.record_id, &cur, c.kind == "restore")
        } else {
            let cur = match Uuid::parse_str(&c.record_id) {
                Ok(u) => st::get(ctx, app, model, u).await.ok(),
                Err(_) => None,
            };
            update_call(
                app,
                model,
                &c.record_id,
                c.app_ver,
                &patch_of(&c.fields, &HashMap::new()),
                cur.as_ref(),
            )
        };
        let probe = match c.kind {
            "insert" => insert_fields(&c.fields),
            "update" => patch_of(&c.fields, &HashMap::new()),
            _ => Value::Null,
        };
        let mut msgs = refused_columns(app, model, c.kind, &probe);
        if msgs.is_empty() {
            msgs = dry(ctx, &cap, inp).await;
        }
        if !msgs.is_empty() {
            c.messages
                .extend(msgs.into_iter().map(|m| format!("rejected:{m}")));
            c.kind = "invalid";
            c.selected = false;
        }
    }
    let file_sha = crate::export::sha_hex(&bytes);
    let mut warnings = built.warnings;
    let prior = st::list_all(
        ctx,
        "excel",
        "xs_changeset",
        Some(json!({ "workbook_id": meta("workbook_id") })),
        &[],
    )
    .await?;
    for p in &prior {
        if st::str_of(p, "file_sha") == Some(file_sha.as_str()) {
            let runs = runs_of(ctx, &st::id_of(p)?.to_string()).await?;
            if state_of(&runs) == "applied" {
                warnings.push("already_applied_file".into());
                break;
            }
        }
    }
    let counts = {
        let mut c = built.counts;
        let n = |k: &str| changes.iter().filter(|x| x.kind == k).count();
        c["update"] = json!(n("update"));
        c["conflict"] = json!(n("conflict"));
        c["insert"] = json!(n("insert"));
        c["remove"] = json!(n("remove"));
        c["restore"] = json!(n("restore"));
        c["invalid"] = json!(n("invalid"));
        c
    };
    let file_name = input
        .get("file_name")
        .or_else(|| input.get("path"))
        .and_then(Value::as_str)
        .unwrap_or("");
    let cs_id = sotun_engine::unit(ctx, async {
        for p in &prior {
            let pid = st::id_of(p)?.to_string();
            if runs_of(ctx, &pid).await?.is_empty() {
                st::create(
                    ctx,
                    "excel",
                    "xs_run",
                    &st::rec(json!({ "changeset_id": pid, "kind": "superseded", "at": at_of(now_nanos()), "source": "excel", "counts": {} })),
                    &[],
                )
                .await?;
            }
        }
        let cs = st::create(
            ctx,
            "excel",
            "xs_changeset",
            &st::rec(json!({
                "workbook_id": meta("workbook_id"), "generation": generation, "model": model_path,
                "rel_path": st::str_of(&wb, "rel_path").unwrap_or(""), "file_name": file_name,
                "file_sha": file_sha, "source": input.get("source").and_then(Value::as_str).unwrap_or("manual"),
                "ingested_at": iso_now(), "unit_scale": unit_scale, "counts": counts,
                "warnings": warnings, "mass_removal": built.mass_removal,
            })),
            &[],
        )
        .await?;
        let cid = st::id_of(&cs)?.to_string();
        for c in &changes {
            st::create(
                ctx,
                "excel",
                "xs_change",
                &st::rec(json!({
                    "changeset_id": cid, "row_no": c.row_no, "record_id": c.record_id, "kind": c.kind,
                    "row_label": c.label, "base_ver": c.base_ver, "app_ver": c.app_ver,
                    "fields": c.fields, "messages": c.messages, "selected": c.selected,
                })),
                &[],
            )
            .await?;
        }
        Ok(cid)
    })
    .await?;
    get(ctx, &json!({ "changeset_id": cs_id })).await
}

/// The capability and input for an update. Models whose generic writes are forbidden (the party
/// book checks balances and name clashes in its own command) are changed through that command;
/// its input is the whole editable record, so the stored row is merged with the patch first.
fn update_call(
    app: &str,
    model: &str,
    id: &str,
    ver: i64,
    patch: &Value,
    cur: Option<&Record>,
) -> (String, Value) {
    if (app, model) == ("party", "party")
        && let Some(cur) = cur
    {
        let mut m: Map<String, Value> = cur.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        if let Some(p) = patch.as_object() {
            for (k, v) in p {
                m.insert(k.clone(), v.clone());
            }
        }
        if let Some(g) = m.get("group_name").cloned() {
            m.insert("group".into(), g);
        }
        if let Some(r) = m.get("roles").and_then(Value::as_str) {
            let list: Vec<Value> = r
                .split(',')
                .filter(|t| !t.is_empty())
                .map(|t| json!(t))
                .collect();
            m.insert("roles".into(), Value::Array(list));
        }
        m.insert("id".into(), json!(id));
        // the party command is strict: keep only the keys of its input, not stored extras
        const PARTY_KEYS: &[&str] = &[
            "id",
            "name",
            "kind",
            "phone",
            "phone2",
            "phone3",
            "phone4",
            "group",
            "roles",
            "city",
            "credit_limit_minor",
            "tax_id",
            "address",
            "notes",
            "profile",
            "active",
        ];
        m.retain(|k, _| PARTY_KEYS.contains(&k.as_str()));
        return ("sb_party.party.update".into(), Value::Object(m));
    }
    if (app, model) == ("ledger", "account")
        && let Some(cur) = cur
    {
        let mut m: Map<String, Value> = cur.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        if let Some(p) = patch.as_object() {
            for (k, v) in p {
                m.insert(k.clone(), v.clone());
            }
        }
        m.insert("id".into(), json!(id));
        return ("sb_ledger.account.save".into(), account_save_input(m));
    }
    if (app, model) == ("money", "cash_account")
        && let Some(cur) = cur
    {
        let mut m: Map<String, Value> = cur.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        if let Some(p) = patch.as_object() {
            for (k, v) in p {
                m.insert(k.clone(), v.clone());
            }
        }
        m.insert("id".into(), json!(id));
        return ("sb_money.account.save".into(), cash_account_input(m));
    }
    if (app, model) == ("stock", "item")
        && let Some(cur) = cur
    {
        let mut m: Map<String, Value> = cur.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        if let Some(p) = patch.as_object() {
            for (k, v) in p {
                m.insert(k.clone(), v.clone());
            }
        }
        m.insert("id".into(), json!(id));
        return ("sb_stock.item.update".into(), item_input(m));
    }
    (
        format!("{app}.{model}.update"),
        json!({ "id": id, "version": ver, "fields": patch }),
    )
}

/// The capability and input for a new record. Models whose generic writes are forbidden are
/// created through their own command (the same one the screens use).
fn insert_call(app: &str, model: &str, fields: &Value) -> (String, Value) {
    let m = fields.as_object().cloned().unwrap_or_default();
    match (app, model) {
        ("ledger", "account") => ("sb_ledger.account.save".into(), account_save_input(m)),
        ("stock", "item") => ("sb_stock.item.create".into(), item_input(m)),
        ("money", "cash_account") => ("sb_money.account.save".into(), cash_account_input(m)),
        _ => (format!("{app}.{model}.create"), json!({ "fields": fields })),
    }
}

/// `sb_ledger.account.save` input from an account record: the stored `parent` is the command's
/// `parent_id`; the command itself keeps the type, the group flag, system accounts and balances.
fn account_save_input(mut m: Map<String, Value>) -> Value {
    if let Some(p) = m.get("parent").cloned() {
        m.insert("parent_id".into(), p);
    }
    const KEYS: &[&str] = &[
        "id",
        "code",
        "name",
        "type",
        "parent_id",
        "is_group",
        "active",
    ];
    m.retain(|k, _| KEYS.contains(&k.as_str()));
    Value::Object(m)
}

/// `sb_money.account.save` input from a cash / bank account record. The command keeps the kind and
/// the currency of an account that exists, and refuses to hide one that still holds money.
fn cash_account_input(m: Map<String, Value>) -> Value {
    let mut o = Map::new();
    for k in [
        "id",
        "name",
        "kind",
        "account_no",
        "branch",
        "bank",
        "open_date",
        "hide_in_vouchers",
        "active",
    ] {
        if let Some(v) = m.get(k).filter(|v| !v.is_null()) {
            o.insert(k.into(), v.clone());
        }
    }
    Value::Object(o)
}

/// The units the item screens know (`ItemUnit`); the stored `pcs` reads as `piece`.
const ITEM_UNITS: [&str; 5] = ["piece", "gram", "box", "kg", "meter"];

fn item_unit(uom: Option<&str>) -> &'static str {
    ITEM_UNITS
        .iter()
        .copied()
        .find(|u| Some(*u) == uom)
        .unwrap_or("piece")
}

/// `sb_stock.item.create` / `.update` input (`ItemInput`) from an item record, with the
/// workbook's column names mapped: `uom` -> `unit`, `sale_price_minor` -> `price_minor`.
fn item_input(m: Map<String, Value>) -> Value {
    let mut o = Map::new();
    for k in [
        "id",
        "code",
        "name",
        "category",
        "barcode",
        "active",
        "cost_minor",
    ] {
        if let Some(v) = m.get(k).filter(|v| !v.is_null()) {
            o.insert(k.into(), v.clone());
        }
    }
    o.insert(
        "unit".into(),
        json!(item_unit(m.get("uom").and_then(Value::as_str))),
    );
    if let Some(v) = m.get("sale_price_minor").filter(|v| !v.is_null()) {
        o.insert("price_minor".into(), v.clone());
    }
    if let Some(v) = m.get("reorder_level").filter(|v| !v.is_null()) {
        o.insert("reorder_level".into(), v.clone());
    }
    Value::Object(o)
}

/// Columns a command-routed model can take from a workbook. A change to any other column is
/// refused on its row: writing it generically would go around the command's own guards (an
/// account type after use, an item's unit after stock moves, whether an item is tracked).
fn refused_columns(app: &str, model: &str, kind: &str, patch: &Value) -> Vec<String> {
    let allowed: &[&str] = match (app, model) {
        ("ledger", "account") => &["code", "name", "type", "parent", "is_group", "active"],
        ("money", "cash_account") if kind == "insert" => &[
            "name",
            "kind",
            "account_no",
            "branch",
            "bank",
            "open_date",
            "hide_in_vouchers",
        ],
        ("money", "cash_account") => &[
            "name",
            "account_no",
            "branch",
            "bank",
            "open_date",
            "hide_in_vouchers",
            "active",
        ],
        ("stock", "item") if kind == "insert" => &[
            "code",
            "name",
            "category",
            "uom",
            "sale_price_minor",
            "cost_minor",
            "reorder_level",
            "barcode",
        ],
        ("stock", "item") => &[
            "code",
            "name",
            "category",
            "uom",
            "sale_price_minor",
            "reorder_level",
            "barcode",
            "active",
        ],
        _ => return Vec::new(),
    };
    // what a new item gets anyway: a goods item with stock tracking, active
    let default = |k: &str, v: &Value| {
        kind == "insert"
            && (app, model) == ("money", "cash_account")
            && k == "active"
            && v == &json!(true)
            || kind == "insert"
                && (app, model) == ("stock", "item")
                && match k {
                    "kind" => v == "goods",
                    "track_stock" | "active" => v == &json!(true),
                    _ => false,
                }
    };
    patch
        .as_object()
        .into_iter()
        .flatten()
        .filter(|(k, v)| !allowed.contains(&k.as_str()) && !default(k, v))
        .map(|(k, _)| format!("column_not_editable:{k}"))
        .collect()
}

/// Hide (archive) or show (restore) a party. Nothing is ever deleted; hiding a party with an open
/// balance is refused by the command.
fn active_call(id: &str, cur: &Record, on: bool) -> (String, Value) {
    update_call(
        "party",
        "party",
        id,
        st::version_of(cur),
        &json!({ "active": on }),
        Some(cur),
    )
}

/// Fields of an insert: every convertible non-empty cell.
fn insert_fields(fields: &[Value]) -> Value {
    let mut m = Map::new();
    for f in fields {
        if f["class"] == "invalid" {
            continue;
        }
        if let Some(k) = f["key"].as_str()
            && !f["excel_raw"].is_null()
        {
            m.insert(k.to_string(), f["excel_raw"].clone());
        }
    }
    Value::Object(m)
}

/// Fields of an update: the file's side of every field the file changed; conflicts only when the
/// reviewer chose "excel" for that field.
fn patch_of(fields: &[Value], choice: &HashMap<String, String>) -> Value {
    let mut m = Map::new();
    for f in fields {
        let Some(k) = f["key"].as_str() else { continue };
        let take = match f["class"].as_str() {
            Some("excel_only") => true,
            Some("conflict") => choice.get(k).map(String::as_str) == Some("excel"),
            _ => false,
        };
        if take {
            m.insert(k.to_string(), f["excel_raw"].clone());
        }
    }
    Value::Object(m)
}

struct Plan {
    change_id: String,
    op: &'static str,
    cap: String,
    input: Value,
    record_id: String,
    patch: Value,
    fields: Vec<Value>,
    choice: HashMap<String, String>,
}

fn json_list(v: Option<&Value>) -> Vec<Value> {
    v.and_then(Value::as_array).cloned().unwrap_or_default()
}

/// Apply the selected changes of a changeset in one unit of work.
pub async fn apply(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = as_uuid(input, "changeset_id")?;
    let cs = st::get(ctx, "excel", "xs_changeset", id).await?;
    let cs_id = id.to_string();
    if state_of(&runs_of(ctx, &cs_id).await?) != "staged" {
        return Err(bad("excel.changeset_not_staged"));
    }
    let model_path = st::str_of(&cs, "model").unwrap_or("").to_string();
    let (app, model) = split_model(&model_path).ok_or_else(|| bad("excel.bad_model"))?;
    let cat = ctx.resource::<AppCatalog>()?;
    let def = cat
        .0
        .iter()
        .find(|a| a.app == app)
        .and_then(|a| a.models.get(model))
        .ok_or_else(|| bad("excel.unknown_model"))?
        .clone();
    let all = st::list_all(
        ctx,
        "excel",
        "xs_change",
        Some(json!({ "changeset_id": cs_id })),
        &[],
    )
    .await?;
    let by_id: HashMap<String, &Record> = all
        .iter()
        .filter_map(|c| Some((st::id_of(c).ok()?.to_string(), c)))
        .collect();
    // The selection: explicit rows, else the rows ticked at ingest.
    let mut picked: Vec<(String, HashMap<String, String>)> = Vec::new();
    if let Some(rows) = input.get("rows").and_then(Value::as_array) {
        for r in rows {
            let cid = r
                .get("change_id")
                .and_then(Value::as_str)
                .ok_or_else(|| bad("excel.bad_change_id"))?
                .to_string();
            let mut ch = HashMap::new();
            if let Some(o) = r.get("fields").and_then(Value::as_object) {
                for (k, v) in o {
                    if let Some(s) = v.as_str() {
                        ch.insert(k.clone(), s.to_string());
                    }
                }
            }
            picked.push((cid, ch));
        }
    } else {
        for c in &all {
            if c.get("selected").and_then(Value::as_bool) == Some(true) {
                picked.push((st::id_of(c)?.to_string(), HashMap::new()));
            }
        }
    }
    let mass = cs.get("mass_removal").and_then(Value::as_bool) == Some(true);
    let removals = picked
        .iter()
        .filter(|(c, _)| by_id.get(c).and_then(|r| st::str_of(r, "kind")) == Some("remove"))
        .count();
    if mass && removals > 0 && input.get("confirm_removals").and_then(Value::as_bool) != Some(true)
    {
        return Err(bad("excel.confirm_removals"));
    }
    let mut skipped: Vec<Value> = Vec::new();
    let mut plans: Vec<Plan> = Vec::new();
    let mut seen_ids: std::collections::HashSet<String> = Default::default();
    for (cid, choice) in picked {
        let Some(c) = by_id.get(&cid) else {
            skipped.push(json!({ "change_id": cid, "reason": "unknown_change" }));
            continue;
        };
        let kind = st::str_of(c, "kind").unwrap_or("");
        let rid = st::str_of(c, "record_id").unwrap_or("").to_string();
        let fields = json_list(c.get("fields"));
        if !seen_ids.insert(cid.clone()) {
            continue;
        }
        let (op, cap, inp, patch) = match kind {
            "update" | "conflict" => {
                let patch = patch_of(&fields, &choice);
                if patch.as_object().is_none_or(|m| m.is_empty()) {
                    skipped.push(json!({ "change_id": cid, "reason": "nothing_to_apply" }));
                    continue;
                }
                (
                    "update",
                    format!("{app}.{model}.update"),
                    json!({ "id": rid, "version": 0, "fields": patch }),
                    patch,
                )
            }
            "insert" => {
                let f = insert_fields(&fields);
                let (cap, inp) = insert_call(app, model, &f);
                ("insert", cap, inp, f)
            }
            "remove" => (
                "archive",
                format!("{app}.{model}.delete"),
                json!({ "id": rid, "version": 0 }),
                Value::Null,
            ),
            "restore" if classify::is_party(app, model) => (
                "restore",
                "sb_party.party.update".to_string(),
                json!({ "id": rid }),
                json!({ "active": true }),
            ),
            _ => {
                skipped
                    .push(json!({ "change_id": cid, "reason": format!("not_applicable:{kind}") }));
                continue;
            }
        };
        plans.push(Plan {
            change_id: cid,
            op,
            cap,
            input: inp,
            record_id: rid,
            patch,
            fields,
            choice,
        });
    }
    // Re-read each record: it must still look like it did on the review screen.
    let mut ready: Vec<(Plan, i64, Record)> = Vec::new();
    for mut p in plans {
        let (ver, cur) = if p.op == "insert" {
            (0, Record::new())
        } else {
            let Some(uid) = Uuid::parse_str(&p.record_id).ok() else {
                skipped.push(json!({ "change_id": p.change_id, "reason": "bad_id" }));
                continue;
            };
            let Ok(cur) = st::get(ctx, app, model, uid).await else {
                skipped.push(json!({ "change_id": p.change_id, "reason": "record_gone" }));
                continue;
            };
            if cur.get("archived_at").is_some_and(|v| !v.is_null()) {
                skipped.push(json!({ "change_id": p.change_id, "reason": "record_archived" }));
                continue;
            }
            let stale = p.fields.iter().any(|f| {
                let Some(k) = f["key"].as_str() else {
                    return false;
                };
                f["class"] != "invalid" && {
                    let ty = def.fields.get(k).map(|d| d.ty);
                    canon(ty, cur.get(k).unwrap_or(&Value::Null)) != canon(ty, &f["app_raw"])
                }
            });
            if stale {
                skipped.push(json!({ "change_id": p.change_id, "reason": "changed_since_review" }));
                continue;
            }
            (st::version_of(&cur), cur)
        };
        let party = classify::is_party(app, model);
        if party && matches!(p.op, "archive" | "restore") {
            let on = p.op == "restore";
            if classify::is_active(&cur) == on {
                let why = if on { "not_hidden" } else { "already_hidden" };
                skipped.push(json!({ "change_id": p.change_id, "reason": why }));
                continue;
            }
            (p.cap, p.input) = active_call(&p.record_id, &cur, on);
            p.patch = json!({ "active": on });
        } else if p.op == "update" {
            (p.cap, p.input) = update_call(app, model, &p.record_id, ver, &p.patch, Some(&cur));
        } else if p.op != "insert" {
            p.input["version"] = json!(ver);
        }
        let mut msgs = refused_columns(app, model, p.op, &p.patch);
        if msgs.is_empty() {
            msgs = dry(ctx, &p.cap, p.input.clone()).await;
        }
        if !msgs.is_empty() {
            skipped
                .push(json!({ "change_id": p.change_id, "reason": "rejected", "messages": msgs }));
            continue;
        }
        ready.push((p, ver, cur));
    }
    let wid = st::str_of(&cs, "workbook_id").unwrap_or("").to_string();
    let generation = st::int_of(&cs, "generation").unwrap_or(1);
    let t0 = now_nanos();
    let run_id = sotun_engine::unit(ctx, async {
        let run = st::create(
            ctx,
            "excel",
            "xs_run",
            &st::rec(json!({
                "changeset_id": cs_id, "kind": "apply", "at": at_of(t0), "source": "excel",
                "counts": { "applied": ready.len(), "skipped": skipped.len(), "iso": iso_now() },
                "selection": ready.iter().map(|(p, _, _)| json!({ "change_id": p.change_id, "choice": p.choice })).collect::<Vec<_>>(),
            })),
            &[],
        )
        .await?;
        let rid = st::id_of(&run)?.to_string();
        for (i, (p, ver, cur)) in ready.iter().enumerate() {
            let out = ctx.kernel().execute(ctx.clone(), &p.cap, p.input.clone()).await?;
            let target = if p.op == "insert" {
                id_in(&out).ok_or_else(|| bad("excel.insert_without_id"))?
            } else {
                p.record_id.clone()
            };
            let uid = Uuid::parse_str(&target).map_err(|_| bad("excel.bad_id"))?;
            let after = st::get(ctx, app, model, uid).await?;
            let before = match p.op {
                "update" => {
                    let mut b = Map::new();
                    for k in p.patch.as_object().into_iter().flat_map(|m| m.keys()) {
                        b.insert(k.clone(), cur.get(k).cloned().unwrap_or(Value::Null));
                    }
                    Value::Object(b)
                }
                "archive" | "restore" if classify::is_party(app, model) => {
                    json!({ "active": classify::is_active(cur) })
                }
                _ => Value::Null,
            };
            st::create(
                ctx,
                "excel",
                "xs_op",
                &st::rec(json!({
                    "run_id": rid, "changeset_id": cs_id, "kind": "apply", "op": p.op, "model": model_path,
                    "record_id": target, "before": before, "after": p.patch,
                    "version_before": ver, "version_after": st::version_of(&after), "at": at_of(t0 + 1 + i as i128),
                })),
                &[],
            )
            .await?;
            advance_baseline(ctx, &wid, generation, &target, &after, p).await?;
        }
        Ok(rid)
    })
    .await?;
    let n = ready.len();
    Ok(json!({ "run_id": run_id, "applied": n, "skipped": skipped, "changeset_id": cs_id }))
}

/// The baseline of an applied row moves to what the books hold now, so the next ingest only sees
/// edits made after this one.
async fn advance_baseline(
    ctx: &Ctx,
    wid: &str,
    generation: i64,
    id: &str,
    after: &Record,
    p: &Plan,
) -> Result<()> {
    let existing = st::find_one(
        ctx,
        "excel",
        "xs_base_row",
        json!({ "workbook_id": wid, "generation": generation, "record_id": id }),
    )
    .await?;
    let mut vals: Map<String, Value> = existing
        .as_ref()
        .and_then(|b| b.get("base_vals"))
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if p.op == "insert" {
        for (k, v) in p.patch.as_object().into_iter().flatten() {
            vals.insert(k.clone(), v.clone());
        }
    }
    if matches!(p.op, "archive" | "restore")
        && let Some(v) = p.patch.get("active")
    {
        vals.insert("active".to_string(), v.clone());
    }
    for f in &p.fields {
        if let Some(k) = f["key"].as_str()
            && f["class"] != "invalid"
            && let Some(v) = after.get(k)
        {
            vals.insert(k.to_string(), v.clone());
        }
    }
    let ver = st::version_of(after);
    let hash = vals_hash(&vals);
    match existing {
        Some(b) => {
            st::update(
                ctx,
                "excel",
                "xs_base_row",
                st::id_of(&b)?,
                st::version_of(&b),
                &st::rec(json!({ "base_vals": vals, "base_ver": ver, "vals_hash": hash })),
                &[],
            )
            .await?;
        }
        None => {
            st::create(
                ctx,
                "excel",
                "xs_base_row",
                &st::rec(json!({
                    "workbook_id": wid, "generation": generation, "record_id": id,
                    "base_ver": ver, "base_vals": vals, "vals_hash": hash,
                })),
                &[],
            )
            .await?;
        }
    }
    Ok(())
}

/// Undo the last apply of a changeset with compensating writes, newest operation first. A record
/// edited again since the apply is left alone and listed.
pub async fn undo(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = as_uuid(input, "changeset_id")?;
    let cs = st::get(ctx, "excel", "xs_changeset", id).await?;
    let cs_id = id.to_string();
    let runs = runs_of(ctx, &cs_id).await?;
    if state_of(&runs) != "applied" {
        return Err(bad("excel.nothing_to_undo"));
    }
    let apply_run =
        st::id_of(runs.last().ok_or_else(|| bad("excel.nothing_to_undo"))?)?.to_string();
    let model_path = st::str_of(&cs, "model").unwrap_or("").to_string();
    let (app, model) = split_model(&model_path).ok_or_else(|| bad("excel.bad_model"))?;
    let ops = sorted_by_at(
        st::list_all(
            ctx,
            "excel",
            "xs_op",
            Some(json!({ "run_id": apply_run })),
            &[],
        )
        .await?,
    );
    let t0 = now_nanos();
    let mut skipped: Vec<Value> = Vec::new();
    let mut undone = 0usize;
    let run_id = sotun_engine::unit(ctx, async {
        let run = st::create(
            ctx,
            "excel",
            "xs_run",
            &st::rec(json!({ "changeset_id": cs_id, "kind": "undo", "at": at_of(t0), "source": "excel", "counts": { "of": apply_run, "iso": iso_now() } })),
            &[],
        )
        .await?;
        let rid = st::id_of(&run)?.to_string();
        for (i, op) in ops.iter().rev().enumerate() {
            let target = st::str_of(op, "record_id").unwrap_or("").to_string();
            let Ok(uid) = Uuid::parse_str(&target) else { continue };
            let kind = st::str_of(op, "op").unwrap_or("");
            let Ok(cur) = st::get(ctx, app, model, uid).await else {
                skipped.push(json!({ "record_id": target, "reason": "record_gone" }));
                continue;
            };
            let vafter = st::int_of(op, "version_after").unwrap_or(0);
            let archived = cur.get("archived_at").is_some_and(|v| !v.is_null());
            let party = classify::is_party(app, model);
            let hidden = party && !classify::is_active(&cur);
            let same_ver = st::version_of(&cur) == vafter;
            let (undo_op, cap, inp) = match kind {
                // a party is never deleted: undo of an insert or an archive hides / shows it
                "insert" | "restore" if party && same_ver && !hidden => {
                    let (cap, inp) = active_call(&target, &cur, false);
                    ("archive", cap, inp)
                }
                "archive" if party && same_ver && hidden => {
                    let (cap, inp) = active_call(&target, &cur, true);
                    ("restore", cap, inp)
                }
                "update" if !archived && st::version_of(&cur) == vafter => {
                    let before = op.get("before").cloned().unwrap_or(Value::Null);
                    let (cap, inp) = update_call(app, model, &target, vafter, &before, Some(&cur));
                    ("update", cap, inp)
                }
                // an account or item made by the workbook is hidden through its own command
                // (its generic delete is forbidden; an account with a balance stays, and is listed)
                "insert"
                    if !archived
                        && same_ver
                        && matches!(
                            (app, model),
                            ("ledger", "account") | ("stock", "item") | ("money", "cash_account")
                        ) =>
                {
                    let (cap, inp) = update_call(
                        app,
                        model,
                        &target,
                        vafter,
                        &json!({ "active": false }),
                        Some(&cur),
                    );
                    ("archive", cap, inp)
                }
                "insert" if !archived && st::version_of(&cur) == vafter => {
                    ("archive", format!("{app}.{model}.delete"), json!({ "id": target, "version": vafter }))
                }
                "archive" if archived => ("restore", format!("{app}.{model}.restore"), json!({ "id": target })),
                _ => {
                    skipped.push(json!({ "record_id": target, "reason": "changed_since_apply" }));
                    continue;
                }
            };
            ctx.kernel().execute(ctx.clone(), &cap, inp).await?;
            let after = st::get(ctx, app, model, uid).await?;
            st::create(
                ctx,
                "excel",
                "xs_op",
                &st::rec(json!({
                    "run_id": rid, "changeset_id": cs_id, "kind": "undo", "op": undo_op, "model": model_path,
                    "record_id": target, "before": op.get("after"), "after": op.get("before"),
                    "version_before": vafter, "version_after": st::version_of(&after), "at": at_of(t0 + 1 + i as i128),
                })),
                &[],
            )
            .await?;
            undone += 1;
        }
        // a partial undo is still the last event of the changeset (state "undone"): keep the
        // counts on the run, the skipped rows were NOT reverted and need a manual look
        if !skipped.is_empty() {
            st::update(
                ctx,
                "excel",
                "xs_run",
                st::id_of(&run)?,
                st::version_of(&run),
                &st::rec(json!({ "counts": { "of": apply_run, "undone": undone, "skipped": skipped.len(), "partial": true, "iso": iso_now() } })),
                &[],
            )
            .await?;
        }
        Ok(rid)
    })
    .await?;
    Ok(json!({
        "run_id": run_id, "undone": undone, "skipped": skipped, "changeset_id": cs_id,
        "partial": !skipped.is_empty(),
    }))
}

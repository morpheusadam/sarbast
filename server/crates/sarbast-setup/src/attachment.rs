//! Attachments (Fast-Input C): a photo or PDF of a slip, receipt or ID attached to any record.
//!
//! Two append-only models in the setup app: `attachment_blob` (one row per distinct sha256, the
//! bytes live in the file store) and `attachment_link` (one use of a blob by one record). Nothing
//! is ever deleted: removing a link hides it with a reason, replacing it hides it and points at the
//! new link. Only JPEG, PNG, WebP and PDF are accepted (HEIC is converted on the device); the file
//! store checks magic bytes. The `id` role is shown only to managers and holders of
//! `attachment.id_viewer`. Backup: [`manifest_line`], [`strip_manifest`] and [`verify_packed`].
//!
//! Capabilities (`sb_setup.attachment.*`): check, add, list, get, hide, supersede, counts.

use base64::{Engine as _, engine::general_purpose::STANDARD as B64};
use sarbast_posting::st;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use sotun_files::FileService;
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, Result};
use uuid::Uuid;

use crate::util::{self, invalid};

/// Default size limit per file in MB (Settings > Attachments can change it, 1 to 25).
pub const MAX_MB: i64 = 10;
/// Default number of files per record (Settings > Attachments can change it, 1 to 50).
pub const MAX_PER_OWNER: usize = 10;
/// Table name of the manifest line a backup carries.
pub const MANIFEST_TABLE: &str = "_attachment_manifest";

const TYPES: [&str; 4] = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const ROLES: [&str; 4] = ["slip", "receipt", "id", "other"];

fn err(status: u16, code: &str, detail: impl Into<String>) -> Error {
    Error::new(status, code).detail(detail.into())
}

/// Lower-case hex of the SHA-256 of `bytes`.
pub fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn can_see_id(ctx: &Ctx) -> bool {
    let p = &ctx.principal;
    p.is_tenant_admin() || p.has_role("setup.manager") || p.has_role("attachment.id_viewer")
}

fn id_restricted() -> Error {
    err(
        403,
        "attachment.id_restricted",
        "ID documents need extra permission",
    )
}

fn is_manager(ctx: &Ctx) -> bool {
    ctx.principal.is_tenant_admin() || ctx.principal.has_role("setup.manager")
}

/// The limits in force: `(max MB per file, max files per record)` from the company settings.
pub async fn limits(ctx: &Ctx) -> Result<(i64, usize)> {
    let c = util::company(ctx).await?;
    let mb = c
        .as_ref()
        .and_then(|c| st::int_of(c, "attachment_max_mb"))
        .filter(|v| (1..=25).contains(v))
        .unwrap_or(MAX_MB);
    let files = c
        .as_ref()
        .and_then(|c| st::int_of(c, "attachment_max_files"))
        .filter(|v| (1..=50).contains(v))
        .map(|v| v as usize)
        .unwrap_or(MAX_PER_OWNER);
    Ok((mb, files))
}

/// Where the owning record keeps its posting date, by owner kind. Kinds without a date (parties,
/// items, ...) are never "closed".
fn owner_model(kind: &str) -> Option<(&'static str, &'static str)> {
    match kind {
        "invoice" => Some(("trade", "invoice")),
        "journal" => Some(("ledger", "journal_entry")),
        "payment" => Some(("money", "payment")),
        _ => None,
    }
}

/// True when the record sits in a closed accounting period. Computed on the server from the
/// record's own date; the client's word is never taken.
async fn owner_closed(ctx: &Ctx, kind: &str, owner: &str) -> Result<bool> {
    let Some((app, model)) = owner_model(kind) else {
        return Ok(false);
    };
    let Ok(id) = Uuid::try_parse(owner) else {
        return Ok(false);
    };
    let Ok(rec) = st::get(ctx, app, model, id).await else {
        return Ok(false);
    };
    let date = st::str_of(&rec, "date").unwrap_or_default();
    if date.is_empty() {
        return Ok(false);
    }
    Ok(sarbast_posting::closed_period_code(ctx, date)
        .await?
        .is_some())
}

/// The list capabilities that open the owner records of a kind (any one is enough). A kind not
/// named here belongs to the setup manager only.
fn owner_read_caps(kind: &str) -> &'static [&'static str] {
    match kind {
        "party" => &["party.party.list"],
        "item" => &["stock.item.list", "gold.item.list"],
        "invoice" => &["trade.invoice.list"],
        "payment" => &["money.payment.list"],
        "journal" => &["ledger.journal_entry.list"],
        "portal_claim" => &["portal.claim.list", "money.payment.list"],
        _ => &[],
    }
}

/// A restricted shop role holds none of the models' read rights: it opens the papers of its own
/// job, record by record. A purchase, a supplier or money paid out carries what goods cost, however
/// the id was come by.
async fn shop_may(ctx: &Ctx, kind: &str, owner: &str) -> Result<bool> {
    let (app, model) = match kind {
        "item" => return Ok(true),
        "party" => ("party", "party"),
        "invoice" => ("trade", "invoice"),
        "payment" => ("money", "payment"),
        _ => return Ok(false),
    };
    let seller = ctx.principal.has_role(sarbast_posting::shop_roles::SELLER);
    let Some(id) = Uuid::parse_str(owner).ok().filter(|_| seller) else {
        return Ok(false);
    };
    let supplier = |r: &Record| st::str_of(r, "kind") == Some("supplier");
    let r = st::get(ctx, app, model, id).await?;
    Ok(match kind {
        "party" => !supplier(&r),
        "invoice" => matches!(st::str_of(&r, "kind"), Some("sale" | "sale_return")),
        _ => {
            st::str_of(&r, "kind") == Some("receipt")
                && match st::uuid_of(&r, "party") {
                    Some(p) => !supplier(&st::get(ctx, "party", "party", p).await?),
                    None => true,
                }
        }
    })
}

fn owner_forbidden() -> Error {
    err(
        403,
        "attachment.owner_forbidden",
        "you may not open the documents of this record",
    )
}

/// Whether the caller may open the documents of this one record.
async fn can_read_record(ctx: &Ctx, kind: &str, owner: &str) -> Result<()> {
    if !sarbast_posting::shop_roles::restricted(ctx) {
        return can_read_owner(ctx, kind).await;
    }
    if !shop_may(ctx, kind, owner).await? {
        return Err(owner_forbidden());
    }
    Ok(())
}

/// A document is as private as the record it belongs to: the caller needs the read permission of
/// the owner's model (probed with the caller's own identity), or must be a setup manager.
async fn can_read_owner(ctx: &Ctx, kind: &str) -> Result<()> {
    if is_manager(ctx) {
        return Ok(());
    }
    for cap in owner_read_caps(kind) {
        match ctx
            .kernel()
            .execute(ctx.clone(), cap, json!({ "limit": 1 }))
            .await
        {
            Ok(_) => return Ok(()),
            Err(e) if e.status == 403 => {}
            Err(e) => return Err(e),
        }
    }
    Err(owner_forbidden())
}

fn kind_ok(k: &str) -> bool {
    !k.is_empty()
        && k.len() <= 40
        && k.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

fn owner_of(o: &Map<String, Value>) -> Result<(String, String)> {
    let kind = util::text(o, "owner_kind");
    let id = util::text(o, "owner_id");
    if !kind_ok(&kind) {
        return Err(invalid(
            "owner_kind",
            "a record kind such as `invoice` is needed",
        ));
    }
    if id.is_empty() || id.len() > 60 {
        return Err(invalid("owner_id", "the record id is needed"));
    }
    Ok((kind, id))
}

fn link_json(l: &Record, thumb: Option<Value>, locked: bool) -> Value {
    json!({
        "id": st::id_of(l).map(|i| i.to_string()).unwrap_or_default(),
        "owner_kind": st::str_of(l, "owner_kind"),
        "owner_id": st::str_of(l, "owner_id"),
        "sha256": st::str_of(l, "blob_sha256"),
        "role": st::str_of(l, "role"),
        "name": st::str_of(l, "name"),
        "caption": st::str_of(l, "caption"),
        "mime": st::str_of(l, "mime"),
        "size": st::int_of(l, "size"),
        "hidden": st::bool_of(l, "hidden"),
        "hidden_reason": st::str_of(l, "hidden_reason"),
        "hidden_at": st::str_of(l, "hidden_at"),
        "superseded_by": st::str_of(l, "superseded_by"),
        "closed_period": st::bool_of(l, "closed_period"),
        "created_at": l.get("created_at"),
        "locked": locked,
        "thumb": if locked { Value::Null } else { thumb.unwrap_or(Value::Null) },
    })
}

async fn blob_of(ctx: &Ctx, sha: &str) -> Result<Option<Record>> {
    st::find_one(ctx, "setup", "attachment_blob", json!({ "sha256": sha })).await
}

async fn owner_links(ctx: &Ctx, kind: &str, id: &str, hidden: bool) -> Result<Vec<Record>> {
    let mut f = json!({ "owner_kind": kind, "owner_id": id });
    if !hidden {
        f["hidden"] = json!(false);
    }
    st::list_all(ctx, "setup", "attachment_link", Some(f), &["created_at"]).await
}

fn parse_id(input: &Value, key: &str) -> Result<Uuid> {
    input
        .get(key)
        .and_then(Value::as_str)
        .and_then(|s| Uuid::try_parse(s).ok())
        .ok_or_else(|| invalid(key, "an id is needed"))
}

/// `sb_setup.attachment.check`: which of the given hashes the workspace already holds.
pub async fn check(ctx: &Ctx, input: &Value) -> Result<Value> {
    let mut have = Vec::new();
    for h in input["sha256s"].as_array().into_iter().flatten().take(200) {
        if let Some(h) = h.as_str()
            && blob_of(ctx, h).await?.is_some()
        {
            have.push(h.to_string());
        }
    }
    Ok(json!({ "existing": have }))
}

/// Store the bytes once (or find them) and return `(sha256, size)`.
async fn store_blob(
    ctx: &Ctx,
    o: &Map<String, Value>,
    name: &str,
    mime: &str,
    bytes: Vec<u8>,
) -> Result<()> {
    let pool = ctx.resource::<sqlx::PgPool>()?;
    let files = ctx.resource::<FileService>()?;
    let sha = sha256_hex(&bytes);
    if blob_of(ctx, &sha).await?.is_some() {
        return Ok(());
    }
    let size = bytes.len() as i64;
    let meta = files.upload(&pool, ctx, name, mime, bytes).await?;
    let mut thumb = Value::Null;
    if let Some(t) = o
        .get("thumb_base64")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty() && s.len() < 600_000)
    {
        let made = files
            .attach(
                &pool,
                ctx,
                &json!({ "name": "thumb.jpg", "content_type": "image/jpeg", "data_base64": t }),
            )
            .await;
        match made {
            Ok(v) => thumb = v,
            Err(e) => {
                let _ = files.delete(&pool, ctx, meta.id).await;
                return Err(e);
            }
        }
    }
    let rec = st::rec(json!({
        "sha256": sha, "size": size, "mime": mime,
        "width": util::int(o, "width"), "height": util::int(o, "height"),
        "file": meta.to_json(), "thumb": thumb,
    }));
    match st::create(ctx, "setup", "attachment_blob", &rec, &[]).await {
        Ok(_) => Ok(()),
        Err(e) if st::is_duplicate(&e) => {
            // a parallel upload of the same file won; ours is surplus
            let _ = files.delete(&pool, ctx, meta.id).await;
            files.discard(&pool, ctx, &thumb).await?;
            Ok(())
        }
        Err(e) => {
            let _ = files.delete(&pool, ctx, meta.id).await;
            files.discard(&pool, ctx, &thumb).await?;
            Err(e)
        }
    }
}

/// `sb_setup.attachment.add`: store one file and link it to a record.
pub async fn add(ctx: &Ctx, input: &Value) -> Result<Value> {
    let o = input
        .as_object()
        .ok_or_else(|| invalid("input", "an object is required"))?;
    let (kind, owner) = owner_of(o)?;
    if sarbast_posting::shop_roles::restricted(ctx) {
        can_read_record(ctx, &kind, &owner).await?;
    }
    let role = {
        let r = util::text(o, "role");
        if r.is_empty() { "other".to_string() } else { r }
    };
    if !ROLES.contains(&role.as_str()) {
        return Err(invalid("role", "role must be slip, receipt, id or other"));
    }
    let mime = util::text(o, "content_type").to_ascii_lowercase();
    if !TYPES.contains(&mime.as_str()) {
        return Err(err(
            415,
            "attachment.type_not_allowed",
            "only JPEG, PNG, WebP and PDF can be attached",
        ));
    }
    let (max_mb, max_files) = limits(ctx).await?;
    let data = util::text(o, "data_base64");
    if data.is_empty() {
        return Err(invalid("data_base64", "the file is needed"));
    }
    if data.len() as i64 > max_mb * 1024 * 1024 / 3 * 4 + 8 {
        return Err(err(
            413,
            "attachment.too_large",
            format!("the limit is {max_mb} MB per file"),
        ));
    }
    let bytes = B64
        .decode(data.as_bytes())
        .map_err(|_| invalid("data_base64", "not valid base64"))?;
    if bytes.len() as i64 > max_mb * 1024 * 1024 {
        return Err(err(
            413,
            "attachment.too_large",
            format!("the limit is {max_mb} MB per file"),
        ));
    }
    // the device strips metadata too; the server does not rely on it
    let bytes = crate::exif::strip(&mime, &bytes);
    let name: String = {
        let n = util::text(o, "name");
        if n.is_empty() {
            "attachment".to_string()
        } else {
            n.chars().take(200).collect()
        }
    };
    let sha = sha256_hex(&bytes);
    let size = bytes.len() as i64;
    let current = owner_links(ctx, &kind, &owner, false).await?;
    if let Some(same) = current
        .iter()
        .find(|l| st::str_of(l, "blob_sha256") == Some(sha.as_str()))
    {
        let locked = st::str_of(same, "role") == Some("id") && !can_see_id(ctx);
        return Ok(
            json!({ "link": link_json(same, None, locked), "duplicate": true, "also_on": [] }),
        );
    }
    if current.len() >= max_files {
        return Err(err(
            422,
            "attachment.too_many",
            format!("at most {max_files} files can be attached to one record"),
        ));
    }
    store_blob(ctx, o, &name, &mime, bytes).await?;
    // the same file on other records is worth a muted hint, never a block
    let elsewhere = st::list(
        ctx,
        "setup",
        "attachment_link",
        Some(json!({ "blob_sha256": sha, "hidden": false })),
        &["created_at"],
        20,
    )
    .await?;
    let also_on: Vec<Value> = elsewhere
        .iter()
        .filter(|l| {
            !(st::str_of(l, "owner_kind") == Some(kind.as_str())
                && st::str_of(l, "owner_id") == Some(owner.as_str()))
        })
        // a user who may not open ID documents learns nothing about where one is attached
        .filter(|l| st::str_of(l, "role") != Some("id") || can_see_id(ctx))
        .take(5)
        .map(|l| {
            json!({
                "owner_kind": st::str_of(l, "owner_kind"),
                "owner_id": st::str_of(l, "owner_id"),
            })
        })
        .collect();
    let caption: String = util::text(o, "caption").chars().take(300).collect();
    let rec = st::rec(json!({
        "owner_kind": kind, "owner_id": owner, "blob_sha256": sha, "role": role,
        "name": name, "caption": caption, "mime": mime, "size": size, "hidden": false,
        "closed_period": owner_closed(ctx, &kind, &owner).await?,
    }));
    let link = st::create(ctx, "setup", "attachment_link", &rec, &[]).await?;
    tracing::info!(target: "sarbast::attachment", kind = %kind, owner = %owner, sha = %sha, "attachment added");
    Ok(json!({ "link": link_json(&link, None, false), "duplicate": false, "also_on": also_on }))
}

/// `sb_setup.attachment.list`: the links of one record, each with its thumbnail data URL.
pub async fn list(ctx: &Ctx, input: &Value) -> Result<Value> {
    let o = input
        .as_object()
        .ok_or_else(|| invalid("input", "an object is required"))?;
    let (kind, owner) = owner_of(o)?;
    can_read_record(ctx, &kind, &owner).await?;
    let with_hidden = o
        .get("include_hidden")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let see_id = can_see_id(ctx);
    let pool = ctx.resource::<sqlx::PgPool>()?;
    let files = ctx.resource::<FileService>()?;
    let mut out = Vec::new();
    for l in owner_links(ctx, &kind, &owner, with_hidden).await? {
        let locked = st::str_of(&l, "role") == Some("id") && !see_id;
        let mut thumb = None;
        if !locked
            && let Some(sha) = st::str_of(&l, "blob_sha256")
            && let Some(b) = blob_of(ctx, sha).await?
            && let Some(t) = b.get("thumb").filter(|t| t.is_object())
        {
            thumb = files.data_url(&pool, ctx, t).await?.map(Value::String);
        }
        out.push(link_json(&l, thumb, locked));
    }
    let (max_mb, max_files) = limits(ctx).await?;
    let closed = owner_closed(ctx, &kind, &owner).await?;
    Ok(json!({
        "links": out, "max_per_owner": max_files, "max_mb": max_mb,
        "closed_period": closed, "can_hide_closed": is_manager(ctx),
    }))
}

/// `sb_setup.attachment.get`: the file of one link as a data URL; the stored bytes are re-hashed.
pub async fn get(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = parse_id(input, "link_id")?;
    let link = st::get(ctx, "setup", "attachment_link", id).await?;
    let owner_kind = st::str_of(&link, "owner_kind").unwrap_or_default();
    let owner_id = st::str_of(&link, "owner_id").unwrap_or_default();
    can_read_record(ctx, owner_kind, owner_id).await?;
    if st::str_of(&link, "role") == Some("id") && !can_see_id(ctx) {
        return Err(id_restricted());
    }
    let sha = st::str_of(&link, "blob_sha256")
        .unwrap_or_default()
        .to_string();
    let not_found = || sarbast_posting::Code::NotFound.error();
    let blob = blob_of(ctx, &sha).await?.ok_or_else(not_found)?;
    let pool = ctx.resource::<sqlx::PgPool>()?;
    let files = ctx.resource::<FileService>()?;
    let fid = blob
        .get("file")
        .and_then(|f| f.get("id"))
        .and_then(Value::as_str)
        .and_then(|s| Uuid::try_parse(s).ok())
        .ok_or_else(not_found)?;
    let (meta, bytes) = files.download(&pool, ctx, fid).await?;
    if sha256_hex(&bytes) != sha {
        return Err(err(
            500,
            "attachment.corrupt",
            "the stored file does not match its hash",
        ));
    }
    Ok(json!({
        "data_url": format!("data:{};base64,{}", meta.content_type, B64.encode(&bytes)),
        "name": st::str_of(&link, "name"),
        "mime": meta.content_type,
        "size": bytes.len(),
        "sha256": sha,
    }))
}

async fn hide_link(ctx: &Ctx, id: Uuid, reason: &str) -> Result<Value> {
    let link = st::get(ctx, "setup", "attachment_link", id).await?;
    // whoever may not open a document may not take it away or swap it either
    let owner_kind = st::str_of(&link, "owner_kind").unwrap_or_default();
    let owner_id = st::str_of(&link, "owner_id").unwrap_or_default();
    can_read_record(ctx, owner_kind, owner_id).await?;
    if st::str_of(&link, "role") == Some("id") && !can_see_id(ctx) {
        return Err(id_restricted());
    }
    if st::bool_of(&link, "hidden") {
        return Ok(link_json(&link, None, false));
    }
    // a document in a closed period keeps its paperwork: only a manager may take a file out of view
    if !is_manager(ctx) {
        let kind = st::str_of(&link, "owner_kind").unwrap_or_default();
        let owner = st::str_of(&link, "owner_id").unwrap_or_default();
        if st::bool_of(&link, "closed_period") || owner_closed(ctx, kind, owner).await? {
            return Err(err(
                403,
                "attachment.closed_manager_only",
                "this record is in a closed period: only a manager can hide its attachments",
            ));
        }
    }
    let who = ctx
        .principal
        .user_id
        .map(|u| u.to_string())
        .unwrap_or_default();
    let at = time::OffsetDateTime::now_utc()
        .format(&time::format_description::well_known::Rfc3339)
        .unwrap_or_default();
    let patch = st::rec(json!({
        "hidden": true, "hidden_reason": reason, "hidden_by": who, "hidden_at": at,
    }));
    let l = st::update(
        ctx,
        "setup",
        "attachment_link",
        id,
        st::version_of(&link),
        &patch,
        &[],
    )
    .await?;
    tracing::info!(target: "sarbast::attachment", link = %id, reason = %reason, "attachment hidden");
    Ok(link_json(&l, None, false))
}

/// `sb_setup.attachment.hide`: take a link out of view. A reason is required; the file stays.
pub async fn hide(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = parse_id(input, "link_id")?;
    let reason: String = input["reason"]
        .as_str()
        .unwrap_or_default()
        .trim()
        .chars()
        .take(300)
        .collect();
    if reason.is_empty() {
        return Err(invalid("reason", "say why the attachment is hidden"));
    }
    Ok(json!({ "link": hide_link(ctx, id, &reason).await? }))
}

/// `sb_setup.attachment.supersede`: add a new file to the same record, then hide the old link
/// and point it at the new one. The old link stays visible if the new file is refused.
pub async fn supersede(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = parse_id(input, "link_id")?;
    let old = st::get(ctx, "setup", "attachment_link", id).await?;
    if st::bool_of(&old, "hidden") {
        return Err(err(
            409,
            "attachment.already_hidden",
            "this attachment is already hidden",
        ));
    }
    let mut add_in = input.clone();
    add_in["owner_kind"] = json!(st::str_of(&old, "owner_kind"));
    add_in["owner_id"] = json!(st::str_of(&old, "owner_id"));
    if add_in.get("role").is_none_or(Value::is_null) {
        add_in["role"] = json!(st::str_of(&old, "role"));
    }
    // the old link gives up its slot first, so a full record can still swap a file
    let reason = match input["reason"].as_str().map(str::trim) {
        Some(r) if !r.is_empty() => r.chars().take(300).collect::<String>(),
        _ => "replaced".to_string(),
    };
    hide_link(ctx, id, &reason).await?;
    let added = match add(ctx, &add_in).await {
        Ok(a) => a,
        Err(e) => {
            let cur = st::get(ctx, "setup", "attachment_link", id).await?;
            let undo = st::rec(json!({
                "hidden": false, "hidden_reason": "", "hidden_at": "", "hidden_by": "",
            }));
            st::update(
                ctx,
                "setup",
                "attachment_link",
                id,
                st::version_of(&cur),
                &undo,
                &[],
            )
            .await?;
            return Err(e);
        }
    };
    let new_id = added["link"]["id"].as_str().unwrap_or_default();
    let cur = st::get(ctx, "setup", "attachment_link", id).await?;
    st::update(
        ctx,
        "setup",
        "attachment_link",
        id,
        st::version_of(&cur),
        &st::rec(json!({ "superseded_by": new_id })),
        &[],
    )
    .await?;
    Ok(added)
}

/// `sb_setup.attachment.counts`: visible attachment count per record, for list badges.
pub async fn counts(ctx: &Ctx, input: &Value) -> Result<Value> {
    let kind = input["owner_kind"].as_str().unwrap_or_default();
    if !kind_ok(kind) {
        return Err(invalid(
            "owner_kind",
            "a record kind such as `invoice` is needed",
        ));
    }
    let ids: Vec<&str> = input["owner_ids"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .take(200)
        .collect();
    if sarbast_posting::shop_roles::restricted(ctx) {
        for id in &ids {
            can_read_record(ctx, kind, id).await?;
        }
    } else {
        can_read_owner(ctx, kind).await?;
    }
    let mut m = Map::new();
    if ids.is_empty() {
        return Ok(json!({ "counts": m }));
    }
    let f = json!({ "owner_kind": kind, "owner_id": { "in": ids }, "hidden": false });
    for l in st::list_all(ctx, "setup", "attachment_link", Some(f), &[]).await? {
        let k = st::str_of(&l, "owner_id").unwrap_or_default().to_string();
        let n = m.get(&k).and_then(Value::as_i64).unwrap_or(0);
        m.insert(k, json!(n + 1));
    }
    Ok(json!({ "counts": m }))
}

/// The backup manifest line: every blob with its hash, size and type, and the records using it.
pub async fn manifest_line(ctx: &Ctx) -> Result<String> {
    let blobs = st::list_all(ctx, "setup", "attachment_blob", None, &["sha256"]).await?;
    let links = st::list_all(ctx, "setup", "attachment_link", None, &["created_at"]).await?;
    let entries: Vec<Value> = blobs
        .iter()
        .map(|b| {
            let sha = st::str_of(b, "sha256").unwrap_or_default();
            let owners: Vec<Value> = links
                .iter()
                .filter(|l| st::str_of(l, "blob_sha256") == Some(sha))
                .map(|l| {
                    json!({
                        "kind": st::str_of(l, "owner_kind"),
                        "id": st::str_of(l, "owner_id"),
                    })
                })
                .collect();
            json!({
                "sha256": sha, "size": st::int_of(b, "size"),
                "mime": st::str_of(b, "mime"), "owners": owners,
            })
        })
        .collect();
    let row = json!({ "version": 1, "blobs": entries });
    Ok(format!(
        "{{\"table\":\"{MANIFEST_TABLE}\",\"row\":{row}}}\n"
    ))
}

/// Check a packed backup before it is restored: every file line must hash to the sha256 its rows
/// state, and every manifest entry must have its bytes. Returns the number of files checked.
pub fn verify_packed(ndjson: &str) -> Result<usize> {
    let bad = |why: String| err(400, "backup.corrupt", why);
    let mut bytes_by_id: std::collections::HashMap<String, Vec<u8>> = Default::default();
    let mut wanted: Vec<(String, String)> = Vec::new();
    let mut manifest: Vec<String> = Vec::new();
    for (n, line) in ndjson.lines().enumerate() {
        if line.trim().is_empty() {
            continue;
        }
        let Ok(v) = serde_json::from_str::<Value>(line) else {
            return Err(bad(format!("line {} is not valid JSON", n + 1)));
        };
        if v["table"] == "_file" {
            let (Some(id), Some(data)) = (
                v["row"]["id"].as_str().filter(|s| !s.is_empty()),
                v["row"]["data_base64"].as_str(),
            ) else {
                return Err(bad(format!("line {} is a file without id or data", n + 1)));
            };
            let b = B64
                .decode(data)
                .map_err(|_| bad(format!("file {id} is not valid base64")))?;
            bytes_by_id.insert(id.to_string(), b);
        } else if v["table"] == MANIFEST_TABLE {
            for b in v["row"]["blobs"].as_array().into_iter().flatten() {
                if let Some(s) = b["sha256"].as_str() {
                    manifest.push(s.to_string());
                }
            }
        } else if let Some(row) = v["row"].as_object() {
            for f in row.values() {
                if let (Some(id), Some(sha)) = (f["id"].as_str(), f["sha256"].as_str())
                    && f.get("content_type").is_some()
                {
                    wanted.push((id.to_string(), sha.to_string()));
                }
            }
        }
    }
    let mut hashes = std::collections::HashSet::new();
    for (id, b) in &bytes_by_id {
        let h = sha256_hex(b);
        if let Some((_, sha)) = wanted.iter().find(|(i, _)| i == id)
            && h != *sha
        {
            return Err(bad(format!("file {id} does not match its hash")));
        }
        hashes.insert(h);
    }
    for sha in &manifest {
        if !hashes.contains(sha) {
            return Err(bad(format!(
                "attachment {sha} is in the manifest but its bytes are missing"
            )));
        }
    }
    Ok(bytes_by_id.len())
}

/// The backup text without the manifest line (the importer knows no such table).
pub fn strip_manifest(ndjson: &str) -> String {
    let mut out = String::with_capacity(ndjson.len());
    for line in ndjson.lines() {
        let manifest = line.contains(MANIFEST_TABLE)
            && serde_json::from_str::<Value>(line).is_ok_and(|v| v["table"] == MANIFEST_TABLE);
        if !manifest {
            out.push_str(line);
            out.push('\n');
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hash_of_empty_input() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn kinds_are_plain_words() {
        assert!(kind_ok("invoice") && kind_ok("journal_entry"));
        assert!(!kind_ok("") && !kind_ok("A b") && !kind_ok("../x"));
    }

    #[test]
    fn tampered_file_line_is_refused() {
        let sha = sha256_hex(b"hello");
        let row = format!(
            r#"{{"table":"setup_attachment_blob","row":{{"sha256":"{sha}","file":{{"id":"f1","sha256":"{sha}","content_type":"image/png"}}}}}}"#
        );
        let file = |d: &[u8]| {
            format!(
                r#"{{"table":"_file","row":{{"id":"f1","name":"a","content_type":"image/png","data_base64":"{}"}}}}"#,
                B64.encode(d)
            )
        };
        assert_eq!(
            verify_packed(&format!("{row}\n{}\n", file(b"hello"))).unwrap(),
            1
        );
        assert!(verify_packed(&format!("{row}\n{}\n", file(b"hellp"))).is_err());
    }
    #[test]
    fn verify_packed_reports_lines_it_cannot_read() {
        let ok = format!(
            r#"{{"table":"_file","row":{{"id":"f1","data_base64":"{}"}}}}"#,
            B64.encode(b"hi")
        );
        // blank lines are fine
        assert_eq!(verify_packed(&format!("\n{ok}\n\n")).unwrap(), 1);
        // a broken line is an error naming its line number, never skipped
        let e = verify_packed(&format!("{ok}\n{{not json\n")).unwrap_err();
        assert_eq!(e.status, 400);
        assert!(e.to_string().contains("line 2"), "{e}");
        // a file line without its id or its data is an error
        for line in [
            r#"{"table":"_file","row":{"data_base64":"aGk="}}"#,
            r#"{"table":"_file","row":{"id":"f2"}}"#,
        ] {
            assert!(verify_packed(&format!("{line}\n")).is_err(), "{line}");
        }
    }
}

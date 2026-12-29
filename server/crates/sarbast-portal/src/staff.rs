//! What the shop does in the app: links, the queue of reported payments, sign-ups, settings.

use sarbast_party::party::NewParty;
use sarbast_party::sms_events;
use sarbast_party::util::{base_unit_code, field_err, money};
use sarbast_posting::errors::map_store;
use sarbast_posting::{Code, modules, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::{Error, Result};
use time::format_description::well_known::Rfc3339;
use time::{Duration, OffsetDateTime};
use uuid::Uuid;

use crate::{APP, public, token};

/// Days a link lives unless the maker says otherwise.
pub(crate) const LINK_DAYS: i64 = 90;
const LIST: u32 = 100;

pub(crate) fn now() -> String {
    stamp(OffsetDateTime::now_utc())
}

pub(crate) fn stamp(t: OffsetDateTime) -> String {
    t.format(&Rfc3339).unwrap_or_default()
}

/// The customer page belongs to the Sales & Inventory edition only.
pub(crate) async fn require_shop(ctx: &Ctx) -> Result<()> {
    if modules::edition_profile(ctx).await? == "inventory" {
        Ok(())
    } else {
        Err(Code::ModuleDisabled.with(
            "the customer page is part of the Sales & Inventory edition",
            &[("module", "inventory".to_string())],
        ))
    }
}

fn tenant(ctx: &Ctx) -> Result<Uuid> {
    ctx.principal
        .tenant_id
        .ok_or_else(|| Error::bad_request("tenant.required"))
}

fn id_in(input: &Value, k: &str) -> Result<Uuid> {
    input
        .get(k)
        .and_then(Value::as_str)
        .and_then(|s| Uuid::parse_str(s).ok())
        .ok_or_else(|| field_err(k, "validation", "an id is needed"))
}

fn str_in<'a>(input: &'a Value, k: &str) -> Option<&'a str> {
    input
        .get(k)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn version(r: &Record) -> i64 {
    st::int_of(r, "version").unwrap_or(1)
}

pub(crate) async fn patch(ctx: &Ctx, model: &str, r: &Record, change: Value) -> Result<Record> {
    st::update(
        ctx,
        APP,
        model,
        st::id_of(r)?,
        version(r),
        &st::rec(change),
        &[],
    )
    .await
}

/// Rows of a portal table whose `status` is `pending`.
pub(crate) async fn waiting(ctx: &Ctx, model: &str) -> Result<i64> {
    let t = sql::table(ctx, APP, model)?;
    let mut tx = sql::read_tx(ctx).await?;
    let (n,): (i64,) = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "select count(*) from {t} where status::text = 'pending' and archived_at is null"
    )))
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(n)
}

/// `sb_portal.counts` -> `{claims, registrations}` waiting for the shop.
pub(crate) async fn counts(ctx: &Ctx, _input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    Ok(json!({
        "claims": waiting(ctx, "claim").await?,
        "registrations": waiting(ctx, "registration").await?,
    }))
}

/// `sb_portal.link.list` `{party_id}`: the links that still open.
pub(crate) async fn link_list(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    let party = id_in(&input, "party_id")?;
    let rows = st::list(
        ctx,
        APP,
        "link",
        Some(json!({ "party": party.to_string(), "preview": false })),
        &["-created_at"],
        LIST,
    )
    .await?;
    let now = now();
    let items: Vec<Value> = rows
        .iter()
        .filter(|r| alive(r, &now))
        .map(|r| {
            json!({
                "id": st::id_of(r).map(|i| i.to_string()).unwrap_or_default(),
                "created_at": st::str_of(r, "created_at"),
                "expires_at": st::str_of(r, "expires_at"),
                "last_opened_at": st::str_of(r, "last_opened_at"),
            })
        })
        .collect();
    Ok(json!({ "items": items }))
}

/// Not revoked and not expired at `now` (both RFC 3339 in UTC, so text order is time order).
pub(crate) fn alive(link: &Record, now: &str) -> bool {
    st::str_of(link, "revoked_at").is_none_or(str::is_empty)
        && st::str_of(link, "expires_at").is_some_and(|e| instant(e) > instant(now))
}

fn instant(s: &str) -> Option<OffsetDateTime> {
    OffsetDateTime::parse(s, &Rfc3339).ok()
}

/// Whether this party may have a page: an active customer.
pub(crate) fn is_customer(party: &Record) -> bool {
    st::bool_of(party, "active") && matches!(st::str_of(party, "kind"), Some("customer" | "both"))
}

/// Make a link for a customer or a sign-up and give back its address, which is never stored.
pub(crate) async fn new_link(
    ctx: &Ctx,
    party: Option<Uuid>,
    registration: Option<Uuid>,
    life: Duration,
    preview: bool,
) -> Result<Value> {
    let secret = token::secret();
    let expires = stamp(OffsetDateTime::now_utc() + life);
    let mut r = json!({
        "token_hash": token::hash(&secret),
        "expires_at": expires,
        "preview": preview,
    });
    if let Some(p) = party {
        r["party"] = json!(p.to_string());
    }
    if let Some(g) = registration {
        r["registration"] = json!(g.to_string());
    }
    let r = st::create(ctx, APP, "link", &st::rec(r), &[])
        .await
        .map_err(map_store)?;
    let token = token::join(tenant(ctx)?, &secret);
    Ok(json!({
        "id": st::id_of(&r)?,
        "token": token,
        "path": format!("/c/{token}"),
        "expires_at": expires,
    }))
}

async fn setting(ctx: &Ctx) -> Result<Option<Record>> {
    Ok(st::list(ctx, APP, "setting", None, &["created_at"], 1)
        .await?
        .into_iter()
        .next())
}

fn public_url(s: Option<&Record>) -> Option<String> {
    s.and_then(|r| st::str_of(r, "public_url"))
        .filter(|u| !u.is_empty())
        .map(str::to_string)
}

/// `sb_portal.link.create` `{party_id, days?, preview?}` -> `{id, token, path, url, expires_at}`.
/// A preview lives one hour, shows the page as the customer sees it and accepts nothing.
pub(crate) async fn link_create(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    let party = id_in(&input, "party_id")?;
    let row = st::get(ctx, "party", "party", party).await?;
    if !is_customer(&row) {
        return Err(field_err(
            "party_id",
            "portal.not_a_customer",
            "only an active customer can have a page",
        ));
    }
    let preview = input.get("preview").and_then(Value::as_bool) == Some(true);
    let life = if preview {
        Duration::hours(1)
    } else {
        let days = input
            .get("days")
            .and_then(Value::as_i64)
            .unwrap_or(LINK_DAYS);
        if !(1..=3650).contains(&days) {
            return Err(field_err("days", "validation", "1 to 3650 days"));
        }
        Duration::days(days)
    };
    let mut out = new_link(ctx, Some(party), None, life, preview).await?;
    let base = public_url(setting(ctx).await?.as_ref());
    out["url"] = json!(base.map(|b| format!("{b}{}", out["path"].as_str().unwrap_or(""))));
    Ok(out)
}

/// `sb_portal.link.revoke` `{id}` or `{party_id}` (all of them) -> `{revoked}`.
pub(crate) async fn link_revoke(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    let filter = match input.get("id") {
        Some(_) => json!({ "id": id_in(&input, "id")?.to_string() }),
        None => json!({ "party": id_in(&input, "party_id")?.to_string() }),
    };
    let now = now();
    let mut revoked = 0;
    for r in st::list_all(ctx, APP, "link", Some(filter), &[]).await? {
        if alive(&r, &now) {
            patch(ctx, "link", &r, json!({ "revoked_at": now })).await?;
            revoked += 1;
        }
    }
    Ok(json!({ "revoked": revoked }))
}

fn status_in(input: &Value) -> Result<&str> {
    match str_in(input, "status").unwrap_or("pending") {
        s @ ("pending" | "approved" | "rejected") => Ok(s),
        _ => Err(field_err("status", "validation", "unknown status")),
    }
}

async fn newest(ctx: &Ctx, model: &str, status: &str) -> Result<Vec<Record>> {
    st::list(
        ctx,
        APP,
        model,
        Some(json!({ "status": status })),
        &["-created_at"],
        LIST,
    )
    .await
}

pub(crate) async fn unit_code(ctx: &Ctx, id: Option<Uuid>) -> Result<String> {
    match id {
        Some(id) => {
            let u = st::get(ctx, "ledger", "unit", id).await?;
            Ok(st::str_of(&u, "code").unwrap_or("").to_string())
        }
        None => base_unit_code(ctx).await,
    }
}

/// Whether this customer's tracking number was already reported or recorded.
pub(crate) async fn reference_used(
    ctx: &Ctx,
    party: Uuid,
    reference: &str,
    except: Option<Uuid>,
) -> Result<bool> {
    if reference.is_empty() {
        return Ok(false);
    }
    let claims = st::list(
        ctx,
        APP,
        "claim",
        Some(json!({ "party": party.to_string(), "reference": reference })),
        &[],
        LIST,
    )
    .await?;
    if claims
        .iter()
        .any(|c| st::id_of(c).ok() != except && st::str_of(c, "status") != Some("rejected"))
    {
        return Ok(true);
    }
    // an approved claim's own receipt carries the same number: only others count
    let own = claims
        .iter()
        .filter(|c| st::id_of(c).ok() == except)
        .find_map(|c| st::uuid_of(c, "payment"));
    let paid = st::list(
        ctx,
        "money",
        "payment",
        Some(json!({ "party": party.to_string(), "reference": reference, "state": "posted" })),
        &[],
        2,
    )
    .await?;
    Ok(paid.iter().any(|p| st::id_of(p).ok() != own))
}

async fn claim_json(ctx: &Ctx, c: &Record) -> Result<Value> {
    let id = st::id_of(c)?;
    let party = st::uuid_of(c, "party").ok_or_else(|| Code::NotFound.error())?;
    let name = st::get(ctx, "party", "party", party).await?;
    let invoice = st::uuid_of(c, "invoice");
    let invoice_no = match invoice {
        Some(i) => st::str_of(&st::get(ctx, "trade", "invoice", i).await?, "number")
            .unwrap_or("")
            .to_string(),
        None => String::new(),
    };
    let unit = unit_code(ctx, st::uuid_of(c, "unit")).await?;
    let reference = st::str_of(c, "reference").unwrap_or("");
    let slip = st::find_one(
        ctx,
        "setup",
        "attachment_link",
        json!({ "owner_kind": "portal_claim", "owner_id": id.to_string(), "hidden": false }),
    )
    .await?;
    let slip_id = slip.as_ref().map(st::id_of).transpose()?;
    Ok(json!({
        "id": id,
        "slip_id": slip_id,
        "party_id": party,
        "party_name": st::str_of(&name, "name"),
        "invoice_id": invoice,
        "invoice_no": invoice_no,
        "amount": money(&unit, st::minor_of(c, "amount_minor")),
        "method": st::str_of(c, "method"),
        "date": st::str_of(c, "date"),
        "reference": reference,
        "cheque_due_date": st::str_of(c, "cheque_due_date"),
        "note": st::str_of(c, "note").unwrap_or(""),
        "status": st::str_of(c, "status"),
        "reason": st::str_of(c, "reason").unwrap_or(""),
        "created_at": st::str_of(c, "created_at"),
        "duplicate": reference_used(ctx, party, reference, Some(id)).await?,
    }))
}

/// `sb_portal.claim.list` `{status?}` -> `{items, pending}`, the newest first.
pub(crate) async fn claim_list(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    let mut items = Vec::new();
    for c in newest(ctx, "claim", status_in(&input)?).await? {
        items.push(claim_json(ctx, &c).await?);
    }
    Ok(json!({ "items": items, "pending": waiting(ctx, "claim").await? }))
}

/// A row that still waits for an answer.
async fn open_row(ctx: &Ctx, model: &str, id: Uuid) -> Result<Record> {
    let r = st::get(ctx, APP, model, id).await?;
    if st::str_of(&r, "status") != Some("pending") {
        return Err(Error::new(409, "portal.already_decided").detail("this was already answered"));
    }
    Ok(r)
}

/// `sb_portal.claim.approve` `{id, account_id, on_account?}` -> `{payment_id, number}`: post a
/// normal receipt for it. The claim is marked first, at the version read, so two clicks at once
/// make one receipt; receipt and mark commit together.
pub(crate) async fn claim_approve(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    sotun_engine::unit(ctx, Box::pin(approve_in_unit(ctx, &input))).await
}

async fn approve_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = id_in(input, "id")?;
    let account = id_in(input, "account_id")?;
    let claim = open_row(ctx, "claim", id).await?;
    let claim = patch(
        ctx,
        "claim",
        &claim,
        json!({ "status": "approved", "decided_at": now() }),
    )
    .await?;
    let cash = st::get(ctx, "money", "cash_account", account).await?;
    let held = unit_code(ctx, st::uuid_of(&cash, "unit")).await?;
    if held != unit_code(ctx, st::uuid_of(&claim, "unit")).await? {
        return Err(field_err(
            "account_id",
            "portal.account_currency",
            "choose an account in the currency of the payment",
        ));
    }
    let text = |k: &str| st::str_of(&claim, k).unwrap_or("").to_string();
    let method = text("method");
    let mut pay = json!({
        "kind": "receipt",
        "party_id": st::uuid_of(&claim, "party"),
        "account_id": account,
        "amount_minor": st::minor_of(&claim, "amount_minor").to_string(),
        "date": text("date"),
        "method": method,
        "reference": text("reference"),
        "memo": text("note"),
    });
    let on_account = input.get("on_account").and_then(Value::as_bool) == Some(true);
    if !on_account && let Some(inv) = st::uuid_of(&claim, "invoice") {
        pay["invoice_id"] = json!(inv);
    }
    if method == "cheque" {
        pay["cheque_number"] = json!(text("reference"));
        pay["cheque_due_date"] = json!(text("cheque_due_date"));
    }
    let saved = sarbast_money::payments::save_in_open_unit(ctx, &pay).await?;
    patch(ctx, "claim", &claim, json!({ "payment": saved["id"] })).await?;
    Ok(json!({ "payment_id": saved["id"], "number": saved["number"] }))
}

fn reason_in(input: &Value) -> String {
    str_in(input, "reason")
        .unwrap_or("")
        .chars()
        .take(300)
        .collect()
}

/// `sb_portal.claim.reject` `{id, reason}`: the customer sees the reason on their page.
pub(crate) async fn claim_reject(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    let claim = open_row(ctx, "claim", id_in(&input, "id")?).await?;
    let change = json!({ "status": "rejected", "reason": reason_in(&input), "decided_at": now() });
    patch(ctx, "claim", &claim, change).await?;
    Ok(json!({ "ok": true }))
}

/// `sb_portal.registration.list` `{status?}` -> `{items, pending}`.
pub(crate) async fn registration_list(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    let rows = newest(ctx, "registration", status_in(&input)?).await?;
    // still undecided and not one brought over with its own customer
    let open = |r: &Record| {
        st::str_of(r, "status") == Some("pending") && st::uuid_of(r, "party").is_none()
    };
    let tail = |r: &Record| public::tail(st::str_of(r, "mobile").unwrap_or("")).to_string();
    let tails: Vec<String> = rows.iter().filter(|r| open(r)).map(tail).collect();
    let holders = public::holders(ctx, &tails).await?;
    let items: Vec<Value> = rows
        .iter()
        .map(|r| {
            let text = |k: &str| st::str_of(r, k).unwrap_or("").to_string();
            json!({
                "known": open(r).then(|| holders.get(&tail(r))).flatten(),
                "id": st::id_of(r).map(|i| i.to_string()).unwrap_or_default(),
                "name": text("name"),
                "mobile": text("mobile"),
                "email": text("email"),
                "address": text("address"),
                "status": text("status"),
                "reason": text("reason"),
                "party_id": st::uuid_of(r, "party"),
                "created_at": text("created_at"),
            })
        })
        .collect();
    Ok(json!({ "items": items, "pending": waiting(ctx, "registration").await? }))
}

/// `sb_portal.registration.approve` `{id, name?}` -> `{party_id}`: a customer with the next code,
/// and the page they already have starts showing their account. `name` renames one whose name is
/// taken.
pub(crate) async fn registration_approve(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    let mut out = sotun_engine::unit(ctx, Box::pin(accept_in_unit(ctx, &input))).await?;
    // after the approval is kept: a message that cannot be written never undoes it
    let party = out["party_id"]
        .as_str()
        .and_then(|p| Uuid::parse_str(p).ok());
    if let Some(party) = party {
        out["message"] = json!(queued(
            sms_events::notify(ctx, "approved", party, &[]).await
        ));
    }
    Ok(out)
}

/// Whether the shop's text message to the person is now waiting to go.
fn queued(written: Result<bool>) -> bool {
    written.unwrap_or_else(|e| {
        tracing::warn!(code = %e.code, "sign-up message not written");
        false
    })
}

async fn accept_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let id = id_in(input, "id")?;
    let reg = open_row(ctx, "registration", id).await?;
    let reg = patch(
        ctx,
        "registration",
        &reg,
        json!({ "status": "approved", "decided_at": now() }),
    )
    .await?;
    let name = str_in(input, "name").or(st::str_of(&reg, "name"));
    // one brought from Zhmeryar already has its (switched off) party
    let party = match st::uuid_of(&reg, "party") {
        Some(party) => {
            let row = st::get(ctx, "party", "party", party).await?;
            let on = st::rec(json!({ "active": true }));
            st::update(ctx, "party", "party", party, version(&row), &on, &[]).await?;
            party
        }
        None => create_party(ctx, &reg, name).await?,
    };
    patch(
        ctx,
        "registration",
        &reg,
        json!({ "party": party.to_string() }),
    )
    .await?;
    let of = json!({ "registration": id.to_string() });
    for link in st::list_all(ctx, APP, "link", Some(of), &[]).await? {
        patch(ctx, "link", &link, json!({ "party": party.to_string() })).await?;
    }
    Ok(json!({ "party_id": party }))
}

async fn create_party(ctx: &Ctx, reg: &Record, name: Option<&str>) -> Result<Uuid> {
    let party = NewParty::parse(&json!({
        "name": name,
        "kind": "customer",
        "phone": st::str_of(reg, "mobile"),
        "address": st::str_of(reg, "address"),
    }))?;
    let row = sarbast_party::party::insert(ctx, &party).await?;
    let party = st::id_of(&row)?;
    if let Some(email) = st::str_of(reg, "email").filter(|e| !e.is_empty()) {
        let change = st::rec(json!({ "email": email }));
        st::update(ctx, "party", "party", party, version(&row), &change, &[]).await?;
    }
    Ok(party)
}

/// `sb_portal.registration.reject` `{id, reason?}`: the row stays, their page says so.
pub(crate) async fn registration_reject(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    let reg = open_row(ctx, "registration", id_in(&input, "id")?).await?;
    let change = json!({ "status": "rejected", "reason": reason_in(&input), "decided_at": now() });
    let reg = patch(ctx, "registration", &reg, change).await?;
    let written = match st::uuid_of(&reg, "party") {
        Some(party) => sms_events::notify(ctx, "rejected", party, &[]).await,
        None => {
            let text = |k: &str| st::str_of(&reg, k).unwrap_or_default();
            sms_events::notify_number(ctx, "rejected", text("name"), text("mobile")).await
        }
    };
    Ok(json!({ "ok": true, "message": queued(written) }))
}

fn setting_json(ctx: &Ctx, s: Option<&Record>) -> Result<Value> {
    let base = public_url(s);
    let path = match s.and_then(|r| st::str_of(r, "register_code")) {
        Some(code) if !code.is_empty() => {
            Some(format!("/c/join/{}", token::join(tenant(ctx)?, code)))
        }
        _ => None,
    };
    let url = base
        .as_ref()
        .zip(path.as_ref())
        .map(|(b, p)| format!("{b}{p}"));
    Ok(json!({ "public_url": base, "register_path": path, "register_url": url }))
}

/// `sb_portal.setting.get` -> `{public_url, register_path, register_url}`.
pub(crate) async fn setting_get(ctx: &Ctx, _input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    setting_json(ctx, setting(ctx).await?.as_ref())
}

/// `sb_portal.setting.save` `{public_url?, register?: "new" | "off"}`. A new sign-up link stops the
/// old one.
pub(crate) async fn setting_save(ctx: &Ctx, input: Value) -> Result<Value> {
    require_shop(ctx).await?;
    let mut change = serde_json::Map::new();
    if let Some(v) = input.get("public_url").and_then(Value::as_str) {
        let url = v.trim().trim_end_matches('/');
        let host = url
            .strip_prefix("https://")
            .or_else(|| url.strip_prefix("http://"));
        let ok = url.is_empty()
            || (url.len() <= 200
                && host.is_some_and(|h| !h.is_empty())
                && !url
                    .contains(|c: char| c.is_whitespace() || matches!(c, '?' | '#' | '"' | '<')));
        if !ok {
            return Err(field_err(
                "public_url",
                "portal.bad_address",
                "an address starting with https:// is needed",
            ));
        }
        change.insert("public_url".into(), json!(url));
    }
    match input.get("register").and_then(Value::as_str) {
        Some("new") => {
            change.insert("register_code".into(), json!(token::secret()));
        }
        Some("off") => {
            change.insert("register_code".into(), json!(""));
        }
        None => {}
        Some(_) => return Err(field_err("register", "validation", "`new` or `off`")),
    }
    let row = match setting(ctx).await? {
        Some(r) => patch(ctx, "setting", &r, Value::Object(change)).await?,
        None => st::create(ctx, APP, "setting", &change, &[])
            .await
            .map_err(map_store)?,
    };
    setting_json(ctx, Some(&row))
}

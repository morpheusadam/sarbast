//! The public routes, all under `/c/`: no login, the secret in the address is the key. Every
//! answer is private and uncached, and an address that does not open always answers the same.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

use axum::Router;
use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path, RawQuery, State};
use axum::http::{HeaderMap, HeaderName, HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Redirect, Response};
use axum::routing::{get, post};
use base64::Engine as _;
use sarbast_party::sms_events;
use sarbast_posting::st;
use sha2::{Digest, Sha256};
use sotun_auth::limit::ClientIp;
use sotun_kernel::Ctx;
use sotun_server::AppState;
use sotun_types::{Door, Principal, Result};
use uuid::Uuid;

use crate::otp::{self, Check, Issue};
use crate::page::{self, Account, Open, Statement};
use crate::public::{self, ClaimForm, ClaimOutcome, Link, Money, Shop, SignUpForm, Who};
use crate::text::Lang;
use crate::token;

/// The public routes, ready to be merged next to the API.
pub fn router(state: AppState) -> Router {
    Router::new()
        .route("/c/{token}", get(account))
        .route("/c/{token}/i/{id}", get(invoice))
        // phone pictures are large; the page shrinks them and the handler checks 5 MB
        .route(
            "/c/{token}/pay",
            post(pay).layer(DefaultBodyLimit::max(12 * 1024 * 1024)),
        )
        .route(
            "/c/join/{token}",
            get(join_form)
                .post(join)
                .layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .layer(axum::middleware::map_response(private))
        .with_state(state)
}

/// Nothing may cache, index, frame or leak these pages, and they load nothing from anywhere.
async fn private(mut response: Response) -> Response {
    static CSP: LazyLock<String> = LazyLock::new(|| {
        let hash = |s: &str| {
            base64::engine::general_purpose::STANDARD.encode(Sha256::digest(s.as_bytes()))
        };
        format!(
            "default-src 'none'; style-src 'sha256-{}'; script-src 'sha256-{}'; img-src data:; \
             form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
            hash(page::CSS),
            hash(page::JS)
        )
    });
    let h = response.headers_mut();
    let mut set = |k: HeaderName, v: &str| {
        if let Ok(v) = HeaderValue::from_str(v) {
            h.insert(k, v);
        }
    };
    set(header::CACHE_CONTROL, "no-store");
    set(header::REFERRER_POLICY, "no-referrer");
    set(header::CONTENT_SECURITY_POLICY, &CSP);
    set(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    set(HeaderName::from_static("x-robots-tag"), "noindex, nofollow");
    response
}

/// At most `max` of `key` in the last minute, per process.
fn allow(key: String, max: usize) -> bool {
    static SEEN: LazyLock<Mutex<HashMap<String, Vec<Instant>>>> = LazyLock::new(Mutex::default);
    let now = Instant::now();
    let fresh = |t: &Instant| now.duration_since(*t) < Duration::from_secs(60);
    let mut seen = SEEN
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    if seen.len() > 10_000 {
        seen.retain(|_, v| v.iter().any(fresh));
    }
    let hits = seen.entry(key).or_default();
    hits.retain(fresh);
    if hits.len() >= max {
        return false;
    }
    hits.push(now);
    true
}

fn html(status: StatusCode, body: String) -> Response {
    (
        status,
        [(header::CONTENT_TYPE, "text/html; charset=utf-8")],
        body,
    )
        .into_response()
}

fn gone(l: Lang) -> Response {
    html(
        StatusCode::NOT_FOUND,
        page::message(l, "gone_title", "gone_help"),
    )
}

fn busy(l: Lang) -> Response {
    html(
        StatusCode::TOO_MANY_REQUESTS,
        page::message(l, "busy_title", "err_rate"),
    )
}

/// Any failure to open looks like a dead link; a real fault is logged (never with the address).
fn failed(l: Lang, e: &sotun_types::Error) -> Response {
    if e.status != 404 {
        tracing::warn!(code = %e.code, detail = ?e.detail, "customer page failed");
    }
    gone(l)
}

fn guest(state: &AppState, tenant: Uuid) -> Ctx {
    let principal = Principal {
        tenant_id: Some(tenant),
        ..Principal::default()
    };
    Ctx::new(&state.kernel, principal, Door::Http)
}

struct Opened {
    ctx: Ctx,
    shop: Shop,
    link: Link,
    base: String,
}

async fn open(state: &AppState, address: &str) -> Result<Opened> {
    let (tenant, secret) = token::split(address).ok_or_else(public::gone)?;
    let ctx = guest(state, tenant);
    let shop = public::shop(&ctx).await?;
    let link = public::link(&ctx, secret).await?;
    Ok(Opened {
        ctx,
        shop,
        link,
        base: format!("/c/{address}"),
    })
}

fn param<'a>(query: Option<&'a str>, key: &str) -> Option<&'a str> {
    query?
        .split('&')
        .find_map(|p| p.strip_prefix(key)?.strip_prefix('='))
}

fn viewer(ip: Option<&str>) -> String {
    format!("view:{}", ip.unwrap_or("?"))
}

async fn account(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Path(address): Path<String>,
    RawQuery(q): RawQuery,
) -> Response {
    let q = q.as_deref();
    let l = Lang::from_query(q);
    if !allow(viewer(ip.as_deref()), 120) {
        return busy(l);
    }
    let opened = match open(&state, &address).await {
        Ok(o) => o,
        Err(e) => return failed(l, &e),
    };
    public::opened(&opened.ctx, &opened.link).await;
    let pay = param(q, "pay").filter(|p| Uuid::parse_str(p).is_ok());
    let sent = param(q, "done").is_some();
    match render(&opened, l, pay, sent, None).await {
        Ok(body) => html(StatusCode::OK, body),
        Err(e) => failed(l, &e),
    }
}

async fn render(
    o: &Opened,
    l: Lang,
    pay: Option<&str>,
    sent: bool,
    refused: Option<(&'static str, &ClaimForm)>,
) -> Result<String> {
    let ctx = &o.ctx;
    let party = match &o.link.who {
        Who::Customer(p) => p,
        Who::SignUp(reg) => return Ok(page::waiting(l, &o.shop, &o.base, reg)),
    };
    let id = st::id_of(party)?;
    let money = Money::load(ctx).await?;
    let balances = public::balances(ctx, &money, id).await?;
    let invoices = public::invoices(ctx, &money, id).await?;
    let payments = public::payments(ctx, &money, id).await?;
    let claims = public::claims(ctx, id, 10).await?;
    let pending = public::pending_claims(ctx, id).await?;
    let mut statements = Vec::new();
    for (unit, _) in &balances {
        statements.push(Statement {
            data: public::statement(ctx, id, &unit.code).await?,
            unit: unit.clone(),
        });
    }
    let open = invoices
        .iter()
        .filter(|i| i.kind == "sale" && i.remaining() > 0)
        .map(|invoice| Open {
            invoice,
            waiting: invoice.remaining()
                - public::room(
                    invoice.remaining(),
                    &pending,
                    Some(invoice.id),
                    &invoice.unit.code,
                    &money,
                ),
        })
        .collect();
    let view = Account {
        shop: &o.shop,
        name: st::str_of(party, "name").unwrap_or(""),
        base: &o.base,
        preview: o.link.preview,
        balances: &balances,
        invoices: &invoices,
        open,
        payments: &payments,
        claims: &claims,
        statements: &statements,
        money: &money,
        today: sarbast_posting::clock::today(ctx).await?,
        pay,
        sent,
        refused,
    };
    Ok(page::account(l, &view))
}

async fn invoice(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Path((address, id)): Path<(String, String)>,
    RawQuery(q): RawQuery,
) -> Response {
    let l = Lang::from_query(q.as_deref());
    if !allow(viewer(ip.as_deref()), 120) {
        return busy(l);
    }
    let body = async {
        let o = open(&state, &address).await?;
        let Who::Customer(party) = &o.link.who else {
            return Err(public::gone());
        };
        let id = Uuid::parse_str(&id).map_err(|_| public::gone())?;
        let money = Money::load(&o.ctx).await?;
        let inv = public::invoice(&o.ctx, &money, st::id_of(party)?, id).await?;
        let lines = public::lines(&o.ctx, &inv).await?;
        let name = st::str_of(party, "name").unwrap_or("");
        Ok(page::invoice(l, &o.shop, name, &o.base, &inv, &lines))
    };
    match body.await {
        Ok(body) => html(StatusCode::OK, body),
        Err(e) => failed(l, &e),
    }
}

/// The fields of a `multipart/form-data` body (all these forms send).
fn multipart(headers: &HeaderMap, body: &[u8]) -> HashMap<String, Vec<u8>> {
    let mut out = HashMap::new();
    let Some(boundary) = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .filter(|v| v.starts_with("multipart/form-data"))
        .and_then(|v| v.split_once("boundary="))
        .map(|(_, b)| b.trim_matches('"'))
        .filter(|b| !b.is_empty() && b.len() <= 100)
    else {
        return out;
    };
    let mark = format!("\r\n--{boundary}").into_bytes();
    let find = |hay: &[u8], needle: &[u8]| hay.windows(needle.len()).position(|w| w == needle);
    // the first mark has no line break before it
    let Some(mut rest) = body.strip_prefix(&mark[2..]) else {
        return out;
    };
    for _ in 0..32 {
        let Some(end) = find(rest, &mark) else { break };
        let part = &rest[..end];
        rest = &rest[end + mark.len()..];
        let Some(split) = find(part, b"\r\n\r\n") else {
            continue;
        };
        let head = String::from_utf8_lossy(&part[..split]);
        if let Some(name) = head
            .split_once(" name=\"")
            .and_then(|(_, r)| r.split_once('"'))
        {
            out.insert(name.0.to_string(), part[split + 4..].to_vec());
        }
    }
    out
}

async fn pay(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Path(address): Path<String>,
    RawQuery(q): RawQuery,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let l = Lang::from_query(q.as_deref());
    if !allow(viewer(ip.as_deref()), 120) {
        return busy(l);
    }
    let o = match open(&state, &address).await {
        Ok(o) => o,
        Err(e) => return failed(l, &e),
    };
    let party = match &o.link.who {
        Who::Customer(p) if !o.link.preview => p,
        _ => return gone(l),
    };
    let Ok(party) = st::id_of(party) else {
        return gone(l);
    };
    if !allow(format!("claim:{}", o.base), 10) {
        return busy(l);
    }
    let mut fields = multipart(&headers, &body);
    let photo = fields.remove("photo").unwrap_or_default();
    let mut text = |k: &str| {
        fields
            .remove(k)
            .map(|v| String::from_utf8_lossy(&v).into_owned())
            .unwrap_or_default()
    };
    let target = text("target");
    let (invoice, unit) = match target.strip_prefix('@') {
        Some(unit) => (String::new(), unit.to_string()),
        None => (target, String::new()),
    };
    let form = ClaimForm {
        invoice,
        unit,
        amount: text("amount"),
        method: text("method"),
        date: text("date"),
        reference: text("reference"),
        due: text("due"),
        note: text("note"),
        nonce: text("nonce"),
        confirmed: text("confirmed") == "1",
        photo,
    };
    let refused = match public::submit_claim(&o.ctx, &o.shop, party, &form).await {
        Ok(ClaimOutcome::Saved) => {
            return Redirect::to(&format!("{}?l={}&done=1", o.base, l.0)).into_response();
        }
        Ok(ClaimOutcome::Refused(why)) => why,
        Err(e) if e.code.starts_with("attachment.") => "err_photo",
        Err(e) => return failed(l, &e),
    };
    match render(&o, l, None, false, Some((refused, &form))).await {
        Ok(body) => html(StatusCode::UNPROCESSABLE_ENTITY, body),
        Err(e) => failed(l, &e),
    }
}

async fn signup(state: &AppState, address: &str) -> Result<(Ctx, Shop)> {
    let (tenant, secret) = token::split(address).ok_or_else(public::gone)?;
    let ctx = guest(state, tenant);
    let shop = public::shop(&ctx).await?;
    public::signup_open(&ctx, secret).await?;
    Ok((ctx, shop))
}

async fn join_form(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Path(address): Path<String>,
    RawQuery(q): RawQuery,
) -> Response {
    let l = Lang::from_query(q.as_deref());
    if !allow(viewer(ip.as_deref()), 120) {
        return busy(l);
    }
    match signup(&state, &address).await {
        Ok((ctx, shop)) => {
            let login = sms_events::code_wanted(&ctx).await.unwrap_or(false);
            let base = format!("/c/join/{address}");
            html(
                StatusCode::OK,
                page::sign_up(l, &shop, &base, &SignUpForm::default(), login, None),
            )
        }
        Err(e) => failed(l, &e),
    }
}

async fn join(
    State(state): State<AppState>,
    ClientIp(ip): ClientIp,
    Path(address): Path<String>,
    RawQuery(q): RawQuery,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let l = Lang::from_query(q.as_deref());
    if !allow(format!("join:{}", ip.as_deref().unwrap_or("?")), 20) {
        return busy(l);
    }
    let (ctx, shop) = match signup(&state, &address).await {
        Ok(x) => x,
        Err(e) => return failed(l, &e),
    };
    if !allow(format!("join-shop:{:?}", ctx.principal.tenant_id), 30) {
        return busy(l);
    }
    let mut fields = multipart(&headers, &body);
    let mut text = |k: &str| {
        fields
            .remove(k)
            .map(|v| String::from_utf8_lossy(&v).into_owned())
            .unwrap_or_default()
    };
    let form = SignUpForm {
        name: text("name"),
        mobile: text("mobile"),
        email: text("email"),
        address: text("address"),
        login: !text("login").is_empty(),
    };
    let code = text("code");
    let again = !text("resend").is_empty();
    let base = format!("/c/join/{address}");
    let wanted = match sms_events::code_wanted(&ctx).await {
        Ok(w) => w,
        Err(e) => return failed(l, &e),
    };
    let refused = |why: &str| {
        html(
            StatusCode::UNPROCESSABLE_ENTITY,
            page::sign_up(l, &shop, &base, &form, wanted, Some(why)),
        )
    };
    let mut proven = false;
    match wanted {
        // without a code nothing but this slows a script down
        // and without a code nobody can prove a number
        false if form.login => return gone(l),
        false => {
            if !allow(format!("join-plain:{}", ip.as_deref().unwrap_or("?")), 5) {
                return busy(l);
            }
        }
        true => {
            let number = match public::check(&ctx, &form).await {
                Ok(Ok(number)) => number,
                Ok(Err(why)) => return refused(why),
                Err(e) => return failed(l, &e),
            };
            let tenant = ctx.principal.tenant_id.unwrap_or_default();
            let typed: String = public::ascii_digits(&code)
                .chars()
                .filter(char::is_ascii_digit)
                .collect();
            let ask = |status: StatusCode, note: Option<&str>| {
                html(
                    status,
                    page::sign_code(l, &shop, &base, &form, &number, note),
                )
            };
            if typed.is_empty() || again {
                let viewer = ip.as_deref().unwrap_or("?");
                return match otp::issue(tenant, &number, viewer) {
                    Issue::Send(code) => {
                        let name = form.name.trim();
                        match sms_events::send_code(&ctx, name, &number, &code).await {
                            Ok(true) => ask(StatusCode::OK, None),
                            sent => {
                                otp::forget(tenant, &number);
                                match sent {
                                    Err(e) => failed(l, &e),
                                    Ok(_) => refused("err_code_send"),
                                }
                            }
                        }
                    }
                    Issue::Wait => ask(StatusCode::OK, Some("err_code_wait")),
                    Issue::Limit => refused("err_code_limit"),
                };
            }
            match otp::check(tenant, &number, &typed) {
                Check::Right if form.login => {
                    return match public::log_in(&ctx, &number).await {
                        Ok(Some(path)) => {
                            Redirect::to(&format!("{path}?l={}", l.0)).into_response()
                        }
                        Ok(None) => refused("err_unknown"),
                        Err(e) => failed(l, &e),
                    };
                }
                Check::Right => proven = true,
                Check::Wrong => return ask(StatusCode::UNPROCESSABLE_ENTITY, Some("err_code")),
                Check::Gone => return ask(StatusCode::UNPROCESSABLE_ENTITY, Some("err_code_old")),
            }
        }
    }
    match public::sign_up(&ctx, &form, proven).await {
        Ok(Ok(path)) => Redirect::to(&format!("{path}?l={}", l.0)).into_response(),
        Ok(Err(why)) => refused(why),
        Err(e) => failed(l, &e),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multipart_fields_and_files() {
        let mut h = HeaderMap::new();
        h.insert(
            header::CONTENT_TYPE,
            HeaderValue::from_static("multipart/form-data; boundary=XX"),
        );
        let body = b"--XX\r\nContent-Disposition: form-data; name=\"a\"\r\n\r\n1\r\n\
--XX\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"s.png\"\r\nContent-Type: image/png\r\n\r\n\x89PNG\r\n\x1a\n\r\n--XX--\r\n";
        let f = multipart(&h, body);
        assert_eq!(f["a"], b"1");
        assert_eq!(f["photo"], b"\x89PNG\r\n\x1a\n");
        assert!(multipart(&HeaderMap::new(), body).is_empty());
    }

    #[test]
    fn the_minute_limit() {
        for _ in 0..3 {
            assert!(allow("test-key".into(), 3));
        }
        assert!(!allow("test-key".into(), 3));
    }
}

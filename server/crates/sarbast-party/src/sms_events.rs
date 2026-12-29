//! Automatic text messages of the shop edition: the events, their texts, the outbox and the
//! delivery. A message is first written to the log as waiting; it becomes "sent" only when the
//! shop's panel takes it (or the user says they sent it from their own phone).

use sarbast_posting::{clock, jalali, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::sms_config::{self, Config};
use crate::smsgw_live::{self, Failure, Outgoing};
use crate::util::{field_err, text};

const APP: &str = "party";

/// Every event a shop can switch on. `approved`, `rejected` and `otp` are raised by the customer
/// page through [`notify`] and [`send_code`]; the rest by [`sweep`].
pub const EVENTS: [&str; 10] = [
    "invoice",
    "payment",
    "due_soon",
    "overdue",
    "cheque_due",
    "instalment_due",
    "approved",
    "rejected",
    "birthday",
    "otp",
];

/// Whether this company runs the shop edition; the others keep their old behaviour.
pub async fn shop(ctx: &Ctx) -> Result<bool> {
    Ok(sarbast_posting::modules::edition_profile(ctx).await? == "inventory")
}

/// `{name}`, `{shop}`, `{amount}`, `{number}`, `{date}`, `{code}`, and the words a shop may write instead.
const WORDS: [(&str, [&str; 4]); 6] = [
    ("name", ["name", "نام", "ناو", "الاسم"]),
    ("shop", ["shop", "فروشگاه", "دوکان", "المتجر"]),
    ("amount", ["amount", "مبلغ", "بڕ", "المبلغ"]),
    ("number", ["number", "شماره", "ژمارە", "الرقم"]),
    ("date", ["date", "تاریخ", "بەروار", "التاريخ"]),
    ("code", ["code", "کد", "کۆد", "الرمز"]),
];

fn lang(preset: &str) -> &'static str {
    match preset {
        "iran" => "fa",
        "krg" => "ckb",
        _ => "en",
    }
}

/// The ready text of an event, in the language of the shop's country.
pub fn default_body(event: &str, lang: &str) -> &'static str {
    match (lang, event) {
        ("fa", "invoice") => {
            "{نام} عزیز، از خرید شما از {فروشگاه} سپاسگزاریم. فاکتور {شماره} به مبلغ {مبلغ} ثبت شد."
        }
        ("fa", "payment") => "{نام} عزیز، {مبلغ} از شما دریافت شد. سپاسگزاریم. {فروشگاه}",
        ("fa", "due_soon") => {
            "{نام} عزیز، سررسید {مبلغ} بابت فاکتور {شماره} تاریخ {تاریخ} است. {فروشگاه}"
        }
        ("fa", "overdue") => {
            "{نام} عزیز، سررسید فاکتور {شماره} ({تاریخ}) گذشته و {مبلغ} مانده است. {فروشگاه}"
        }
        ("fa", "cheque_due") => {
            "{نام} عزیز، چک {شماره} به مبلغ {مبلغ} در تاریخ {تاریخ} سررسید می‌شود. {فروشگاه}"
        }
        ("fa", "instalment_due") => {
            "{نام} عزیز، قسط فاکتور {شماره} به مبلغ {مبلغ} سررسید {تاریخ} است. {فروشگاه}"
        }
        ("fa", "approved") => "{نام} عزیز، ثبت‌نام شما در {فروشگاه} تأیید شد.",
        ("fa", "rejected") => {
            "{نام} عزیز، ثبت‌نام شما در {فروشگاه} تأیید نشد. با فروشگاه تماس بگیرید."
        }
        ("fa", "birthday") => "{نام} عزیز، تولدتان مبارک! {فروشگاه}",
        ("fa", "otp") => "کد تأیید شما در {فروشگاه}: {کد}",
        ("ckb", "invoice") => {
            "بەڕێز {ناو}، سوپاس بۆ کڕینت لە {دوکان}. پسوولەی {ژمارە} بە بڕی {بڕ} تۆمارکرا."
        }
        ("ckb", "payment") => "بەڕێز {ناو}، {بڕ}مان لێ وەرگرتیت. سوپاس. {دوکان}",
        ("ckb", "due_soon") => "بەڕێز {ناو}، کاتی دانی {بڕ}ی پسوولەی {ژمارە} {بەروار}ە. {دوکان}",
        ("ckb", "overdue") => {
            "بەڕێز {ناو}، کاتی پسوولەی {ژمارە} ({بەروار}) تێپەڕیوە و {بڕ} ماوە. {دوکان}"
        }
        ("ckb", "cheque_due") => {
            "بەڕێز {ناو}، چەکی {ژمارە} بە بڕی {بڕ} لە {بەروار} کاتی دێت. {دوکان}"
        }
        ("ckb", "instalment_due") => {
            "بەڕێز {ناو}، قیستی پسوولەی {ژمارە} بە بڕی {بڕ} لە {بەروار}ە. {دوکان}"
        }
        ("ckb", "approved") => "بەڕێز {ناو}، تۆمارکردنەکەت لە {دوکان} پەسەند کرا.",
        ("ckb", "rejected") => {
            "بەڕێز {ناو}، تۆمارکردنەکەت لە {دوکان} پەسەند نەکرا. پەیوەندی بە دوکانەوە بکە."
        }
        ("ckb", "birthday") => "بەڕێز {ناو}، لەدایکبوونت پیرۆز بێت! {دوکان}",
        ("ckb", "otp") => "کۆدی دڵنیاکردنەوەت لە {دوکان}: {کۆد}",
        (_, "invoice") => {
            "Dear {name}, thank you for shopping at {shop}. Invoice {number} for {amount} is recorded."
        }
        (_, "payment") => "Dear {name}, we received {amount} from you. Thank you. {shop}",
        (_, "due_soon") => "Dear {name}, {amount} for invoice {number} is due on {date}. {shop}",
        (_, "overdue") => {
            "Dear {name}, invoice {number} was due on {date} and {amount} is still open. {shop}"
        }
        (_, "cheque_due") => "Dear {name}, cheque {number} for {amount} is due on {date}. {shop}",
        (_, "instalment_due") => {
            "Dear {name}, an instalment of {amount} for invoice {number} is due on {date}. {shop}"
        }
        (_, "approved") => "Dear {name}, your registration at {shop} is approved.",
        (_, "rejected") => {
            "Dear {name}, your registration at {shop} was not approved. Please contact the shop."
        }
        (_, "birthday") => "Dear {name}, happy birthday! {shop}",
        (_, "otp") => "Your code for {shop}: {code}",
        _ => "",
    }
}

/// Puts the values into a text; an unknown `{word}` stays as written. Also returns the values used,
/// in the order they appear, for panels that send by pattern.
pub fn render(body: &str, vars: &[(&str, String)]) -> (String, Vec<(String, String)>) {
    let mut out = String::new();
    let mut used: Vec<(String, String)> = Vec::new();
    let mut rest = body;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        rest = &rest[open..];
        let Some(close) = rest.find('}') else { break };
        let word = &rest[1..close];
        let key = WORDS
            .iter()
            .find(|(_, names)| names.contains(&word))
            .map(|(k, _)| *k);
        match key.and_then(|k| vars.iter().find(|(n, _)| *n == k)) {
            Some((k, v)) => {
                out.push_str(v);
                if !used.iter().any(|(n, _)| n == k) {
                    used.push(((*k).to_string(), v.clone()));
                }
            }
            None => out.push_str(&rest[..=close]),
        }
        rest = &rest[close + 1..];
    }
    out.push_str(rest);
    (out, used)
}

/// What is kept with a message for panels that send by pattern: the values the text used, in
/// order, then the others marked `~`, for a pattern that names them.
fn pack(used: &[(String, String)], all: &[(&str, String)]) -> Vec<(String, String)> {
    let mut out = used.to_vec();
    out.extend(
        all.iter()
            .filter(|(k, _)| !used.iter().any(|(u, _)| u == k))
            .map(|(k, v)| (format!("~{k}"), v.clone())),
    );
    out
}

/// The values of a pattern send. Without `slots` they are the ones the text used; with them, the
/// pattern's own names (numbered ones in number order).
fn pattern_values(
    stored: &[(String, String)],
    slots: &[(String, String)],
) -> Vec<(String, String)> {
    if slots.is_empty() {
        return stored
            .iter()
            .filter(|(k, _)| !k.starts_with('~'))
            .cloned()
            .collect();
    }
    let mut named: Vec<(String, String)> = slots
        .iter()
        .filter_map(|(theirs, ours)| {
            let (_, v) = stored
                .iter()
                .find(|(k, _)| k.trim_start_matches('~') == ours)?;
            Some((theirs.clone(), v.clone()))
        })
        .collect();
    named.sort_by_key(|(k, _)| (k.parse::<u32>().unwrap_or(u32::MAX), k.clone()));
    named
}

/// The saved `{their name: our value}` of a pattern.
fn slots_of(json: &str) -> Vec<(String, String)> {
    serde_json::from_str::<serde_json::Map<String, Value>>(json)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(k, v)| Some((k, v.as_str()?.to_string())))
        .collect()
}

/// A message for the panel; the pattern only when there are values for it (a text written by hand
/// has none).
fn outgoing(
    to: (String, String),
    body: String,
    t: &Template,
    stored: &[(String, String)],
) -> Outgoing {
    let slots = slots_of(&t.slots);
    let contact = stored
        .iter()
        .find(|(k, _)| k.trim_start_matches('~') == "name")
        .map(|(_, v)| v.clone())
        .unwrap_or_default();
    Outgoing {
        to: to.0,
        international: to.1,
        body,
        pattern: if stored.is_empty() {
            String::new()
        } else {
            t.pattern.clone()
        },
        vars: pattern_values(stored, &slots),
        named: !slots.is_empty(),
        contact,
    }
}

/// A mobile number as (local form, international form), checked by the shop's country: Iran
/// `09…`, Iraq `07…`; elsewhere either of those or any `+…` number.
pub fn mobile(preset: &str, phone: &str) -> Option<(String, String)> {
    let digits: String = phone
        .chars()
        .filter_map(|c| match c {
            '۰'..='۹' => char::from_digit(c as u32 - '۰' as u32, 10),
            '٠'..='٩' => char::from_digit(c as u32 - '٠' as u32, 10),
            ' ' | '-' | '(' | ')' | '.' => None,
            c => Some(c),
        })
        .collect();
    let number = |n: &str| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit());
    let national = |country: &str, first: char, len: usize| {
        let plus = format!("+{country}");
        let zeros = format!("00{country}");
        let n = [plus.as_str(), &zeros, country, "0", ""]
            .iter()
            .find_map(|p| {
                digits
                    .strip_prefix(p)
                    .filter(|n| n.len() == len && n.starts_with(first) && number(n))
            })?;
        Some((n.to_string(), format!("+{country}{n}")))
    };
    let iran = || national("98", '9', 10).map(|(n, i)| (format!("0{n}"), i));
    let iraq = || national("964", '7', 10).map(|(n, i)| (format!("00964{n}"), i));
    match preset {
        "iran" => iran(),
        "krg" => iraq(),
        _ => iran().or_else(iraq).or_else(|| {
            digits
                .strip_prefix('+')
                .filter(|n| (8..=15).contains(&n.len()) && number(n))
                .map(|_| (digits.clone(), digits.clone()))
        }),
    }
}

fn unit_word(code: &str, lang: &str) -> String {
    match (lang, code) {
        ("fa", "IRR") => "ریال",
        ("fa", "IRT") => "تومان",
        ("fa", "IQD") => "دینار",
        ("fa", "USD") => "دلار",
        ("ckb", "IRR") => "ڕیاڵ",
        ("ckb", "IRT") => "تمەن",
        ("ckb", "IQD") => "دینار",
        ("ckb", "USD") => "دۆلار",
        _ => code,
    }
    .to_string()
}

/// `1500000` minor units with scale 0 -> `1,500,000 دینار`.
fn amount(minor: i128, scale: i64, code: &str, lang: &str) -> String {
    let digits = minor.unsigned_abs().to_string();
    let scale = usize::try_from(scale).unwrap_or(0).min(12);
    let digits = format!("{digits:0>width$}", width = scale + 1);
    let (whole, part) = digits.split_at(digits.len() - scale);
    let mut out = String::new();
    for (i, c) in whole.chars().enumerate() {
        if i > 0 && (whole.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    let part = part.trim_end_matches('0');
    if !part.is_empty() {
        out.push('.');
        out.push_str(part);
    }
    format!("{out} {}", unit_word(code, lang))
}

/// `YYYY-MM-DD` as the shop writes dates: Jalali in Iran.
fn day(date: &str, preset: &str) -> String {
    let parsed = (|| {
        let mut p = date.split('-');
        let y = p.next()?.parse().ok()?;
        let m: u8 = p.next()?.parse().ok()?;
        let d = p.next()?.parse().ok()?;
        time::Date::from_calendar_date(y, time::Month::try_from(m).ok()?, d).ok()
    })();
    match parsed {
        Some(d) if preset == "iran" => {
            let (y, m, d) = jalali::to_jalali(d);
            format!("{y}/{m:02}/{d:02}")
        }
        _ => date.to_string(),
    }
}

/// The time zone of the company's country profile and that preset; UTC without one.
async fn zone_and_preset(ctx: &Ctx) -> Result<(String, String)> {
    let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
    let preset = company
        .first()
        .and_then(|c| st::str_of(c, "country_profile"))
        .unwrap_or_default()
        .to_string();
    let profile = st::find_one(ctx, "setup", "country_profile", json!({ "code": preset })).await?;
    let zone = profile
        .and_then(|p| p.get("data")?["time_zone"].as_str().map(str::to_string))
        .filter(|z| !z.is_empty())
        .unwrap_or_else(|| clock::preset_zone(&preset).to_string());
    Ok((zone, preset))
}

/// What the whole shop shares while texts are written.
struct Shop {
    name: String,
    preset: String,
    zone: String,
}

impl Shop {
    async fn load(ctx: &Ctx) -> Result<Self> {
        let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
        let name = company
            .first()
            .and_then(|c| st::str_of(c, "name"))
            .unwrap_or_default()
            .to_string();
        let (zone, preset) = zone_and_preset(ctx).await?;
        Ok(Self { name, preset, zone })
    }
}

/// One event's settings; `body` empty means the ready text.
#[derive(Default)]
struct Template {
    id: Option<(Uuid, i64)>,
    active: bool,
    body: String,
    pattern: String,
    slots: String,
    since: String,
}

async fn template(ctx: &Ctx, event: &str) -> Result<Template> {
    let found = st::find_one(ctx, APP, "sms_template", json!({ "key": event })).await?;
    let Some(r) = found else {
        return Ok(Template::default());
    };
    let s = |k: &str| st::str_of(&r, k).unwrap_or_default().to_string();
    Ok(Template {
        id: Some((st::id_of(&r)?, st::version_of(&r))),
        active: st::bool_of(&r, "active"),
        body: s("body"),
        pattern: s("pattern"),
        slots: s("slots"),
        since: s("since"),
    })
}

async fn opted_out(ctx: &Ctx, party: Uuid) -> Result<bool> {
    let row = st::find_one(
        ctx,
        APP,
        "sms_optout",
        json!({ "party": party.to_string() }),
    )
    .await?;
    Ok(row.is_some_and(|r| st::bool_of(&r, "off")))
}

struct Row<'a> {
    party: Option<Uuid>,
    phone: &'a str,
    body: &'a str,
    event: &'a str,
    reference: Option<&'a str>,
    vars: &'a [(String, String)],
    /// Whether the daily run may hand it to the panel by itself.
    auto: bool,
}

/// Writes a waiting message. A number that is no mobile number is written as failed, so the owner
/// sees why nothing went. Returns `false` when the message of this `reference` already exists.
async fn write(ctx: &Ctx, shop: &Shop, row: Row<'_>) -> Result<bool> {
    let valid = mobile(&shop.preset, row.phone).is_some();
    let mut record = json!({
        "phone": row.phone,
        "body": row.body.chars().take(600).collect::<String>(),
        "status": if valid { "queued" } else { "failed" },
        "event": row.event,
        "auto": row.auto,
        "error": if valid { "" } else { "bad_phone" },
    });
    if let Some(p) = row.party {
        record["party"] = json!(p.to_string());
    }
    if let Some(r) = row.reference {
        record["ref"] = json!(r);
    }
    if !row.vars.is_empty() {
        let vars = json!(row.vars).to_string();
        if vars.len() <= 1000 {
            record["vars"] = json!(vars);
        }
    }
    match st::create(ctx, APP, "sms", &st::rec(record), &[]).await {
        Ok(_) => Ok(true),
        Err(e) if st::is_duplicate(&e) => Ok(false),
        Err(e) => Err(e),
    }
}

/// Queues a ready text for a contact (club notices, instalment reminders). Returns whether a new
/// message was written: not without a phone, not for someone who opted out, not twice for one
/// `reference`.
pub async fn enqueue(
    ctx: &Ctx,
    event: &str,
    party: Uuid,
    body: &str,
    reference: Option<&str>,
) -> Result<bool> {
    let p = st::get(ctx, APP, "party", party).await?;
    let phone = st::str_of(&p, "phone").unwrap_or_default().trim();
    if phone.is_empty() || opted_out(ctx, party).await? {
        return Ok(false);
    }
    if let Some(r) = reference
        && st::find_one(ctx, APP, "sms", json!({ "ref": r }))
            .await?
            .is_some()
    {
        return Ok(false);
    }
    let shop = Shop::load(ctx).await?;
    write(
        ctx,
        &shop,
        Row {
            party: Some(party),
            phone,
            body,
            event,
            reference,
            vars: &[],
            auto: true,
        },
    )
    .await
}

/// Raises an event for one contact (the customer page calls this for `approved` and `rejected`).
/// Does nothing unless this is the shop edition and the event is switched on. `vars` may give
/// `amount`, `number` or `date`; `name` and `shop` are filled in.
pub async fn notify(ctx: &Ctx, event: &str, party: Uuid, vars: &[(&str, String)]) -> Result<bool> {
    let p = st::get(ctx, APP, "party", party).await?;
    if opted_out(ctx, party).await? {
        return Ok(false);
    }
    let name = st::str_of(&p, "name").unwrap_or_default();
    let phone = st::str_of(&p, "phone").unwrap_or_default();
    raise(ctx, event, Some(party), name, phone, vars).await
}

/// The same for someone who is no contact: a sign-up that was refused.
pub async fn notify_number(ctx: &Ctx, event: &str, name: &str, phone: &str) -> Result<bool> {
    raise(ctx, event, None, name, phone, &[]).await
}

async fn raise(
    ctx: &Ctx,
    event: &str,
    party: Option<Uuid>,
    name: &str,
    phone: &str,
    vars: &[(&str, String)],
) -> Result<bool> {
    let phone = phone.trim();
    if phone.is_empty() || !EVENTS.contains(&event) || !shop(ctx).await? {
        return Ok(false);
    }
    let t = template(ctx, event).await?;
    if !t.active {
        return Ok(false);
    }
    let shop = Shop::load(ctx).await?;
    let mut all = vec![("name", name.to_string()), ("shop", shop.name.clone())];
    all.extend(vars.iter().cloned());
    let body = if t.body.is_empty() {
        default_body(event, lang(&shop.preset))
    } else {
        &t.body
    };
    let (text, used) = render(body, &all);
    let written = write(
        ctx,
        &shop,
        Row {
            party,
            phone,
            body: &text,
            event,
            reference: None,
            vars: &pack(&used, &all),
            auto: true,
        },
    )
    .await?;
    // the row is kept either way; the answer is whether it can actually go
    Ok(written && mobile(&shop.preset, phone).is_some() && sms_config::load(ctx)?.ready())
}

/// Whether the customer page asks for a code first: the shop has a working panel and has switched
/// the `otp` message on.
pub async fn code_wanted(ctx: &Ctx) -> Result<bool> {
    Ok(shop(ctx).await? && template(ctx, "otp").await?.active && sms_config::load(ctx)?.ready())
}

/// What stands for a code in the log.
const HIDDEN: &str = "••••••";

/// Sends a sign-up code at once. A code that went is not kept in the message log, where staff
/// would read it; one that did not is noted there without the code, so the owner sees why.
/// Returns whether the panel took it.
pub async fn send_code(ctx: &Ctx, name: &str, phone: &str, code: &str) -> Result<bool> {
    let (shop, cfg) = ready(ctx).await?;
    let Some(to) = mobile(&shop.preset, phone) else {
        return Ok(false);
    };
    let t = template(ctx, "otp").await?;
    let all = [
        ("name", name.to_string()),
        ("shop", shop.name.clone()),
        ("code", code.to_string()),
    ];
    let body = if t.body.is_empty() {
        default_body("otp", lang(&shop.preset))
    } else {
        &t.body
    };
    let (text, used) = render(body, &all);
    let mut account = cfg.account();
    // nobody is filed before they proved the number
    account.phonebook.clear();
    let message = outgoing(to, text, &t, &pack(&used, &all));
    let Err(failure) = smsgw_live::send(&account, &message).await else {
        return Ok(true);
    };
    let (error, answer) = match failure {
        Failure::Offline => ("offline", String::new()),
        Failure::Unreachable => ("no_answer", String::new()),
        // a panel may echo the text back
        Failure::Rejected(answer) => ("rejected", answer.replace(code, HIDDEN)),
    };
    tracing::warn!(error, answer = %answer, "sign-up code not sent");
    let [name, shop_name, _] = all;
    let (hidden, _) = render(body, &[name, shop_name, ("code", HIDDEN.to_string())]);
    let row = json!({
        "phone": phone,
        "body": hidden.chars().take(600).collect::<String>(),
        "status": "failed",
        "event": "otp",
        "auto": true,
        "error": error,
        "answer": answer,
    });
    if let Err(e) = st::create(ctx, APP, "sms", &st::rec(row), &[]).await {
        tracing::warn!(code = %e.code, "failed sign-up code not noted");
    }
    Ok(false)
}

/// The reminder button of Instalments: the text, values and reference the daily run writes for
/// this instalment. It goes out by itself only while the event is on; otherwise it waits for the
/// owner. Returns whether a new message was written.
pub async fn instalment(
    ctx: &Ctx,
    line: Uuid,
    party: Uuid,
    due_date: &str,
    number: &str,
    minor: i128,
    unit: &str,
) -> Result<bool> {
    let p = st::get(ctx, APP, "party", party).await?;
    let phone = st::str_of(&p, "phone").unwrap_or_default().trim();
    if phone.is_empty() || opted_out(ctx, party).await? {
        return Ok(false);
    }
    let shop = Shop::load(ctx).await?;
    let t = template(ctx, "instalment_due").await?;
    let scale = st::find_one(ctx, "ledger", "unit", json!({ "code": unit }))
        .await?
        .map_or(0, |u| st::minor_of(&u, "scale"));
    let lang = lang(&shop.preset);
    let vars = [
        (
            "name",
            st::str_of(&p, "name").unwrap_or_default().to_string(),
        ),
        ("shop", shop.name.clone()),
        ("amount", amount(minor, scale as i64, unit, lang)),
        ("number", number.to_string()),
        ("date", day(due_date, &shop.preset)),
    ];
    let body = if t.body.is_empty() {
        default_body("instalment_due", lang)
    } else {
        &t.body
    };
    let (text, used) = render(body, &vars);
    let reference = format!("instalment:{line}:{due_date}");
    let row = Row {
        party: Some(party),
        phone,
        body: &text,
        event: "instalment_due",
        reference: Some(&reference),
        vars: &pack(&used, &vars),
        auto: t.active,
    };
    write(ctx, &shop, row).await
}

/// What may still be claimed on the sale `d`: what the invoice has left after its returns, and no
/// more than the contact still owes in that currency once the newer sales are covered (money paid
/// on account settles the oldest first).
fn open_sql(ctx: &Ctx) -> Result<String> {
    let invoice = sql::table(ctx, "trade", "invoice")?;
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let left = |i: &str| {
        format!(
            "greatest(0, case when {i}.owed_unit is null \
                 then {i}.total_minor - coalesce({i}.paid_minor, 0) \
                 else {i}.doc_total_minor - coalesce({i}.paid_doc_minor, 0) end \
             - coalesce((select sum(case when {i}.owed_unit is null then r.total_minor \
                                    else r.doc_total_minor end) from {invoice} r \
                         where r.return_of = {i}.id and r.state = 'posted' \
                           and r.archived_at is null), 0))"
        )
    };
    Ok(format!(
        "least({own}, greatest(0, \
           coalesce((select sum(l.debit_minor - l.credit_minor) from {jl} l \
              join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
              where l.party = d.party and l.unit = coalesce(d.owed_unit, d.unit) \
                and l.archived_at is null and e.archived_at is null and e.state in {states} \
                and a.system_key in ('ar', 'ap')), 0) \
           - coalesce((select sum({newer}) from {invoice} n \
              where n.party = d.party and n.kind = 'sale' and n.state = 'posted' \
                and n.archived_at is null \
                and coalesce(n.owed_unit, n.unit) = coalesce(d.owed_unit, d.unit) \
                and (coalesce(n.due_date, n.date), n.created_at, n.id) \
                    > (coalesce(d.due_date, d.date), d.created_at, d.id)), 0)))",
        own = left("d"),
        newer = left("n"),
        states = sql::COUNTED_STATES
    ))
}

/// One document that an event applies to and has not been messaged about.
struct Due {
    reference: String,
    party: String,
    name: String,
    phone: String,
    minor: Option<String>,
    unit: Option<String>,
    scale: Option<i64>,
    number: Option<String>,
    date: Option<String>,
}

/// The columns of [`due_query`], in order.
type DueRow = (
    String,
    String,
    String,
    String,
    Option<String>,
    Option<String>,
    Option<i64>,
    Option<String>,
    Option<String>,
);

impl From<DueRow> for Due {
    fn from(r: DueRow) -> Self {
        Self {
            reference: r.0,
            party: r.1,
            name: r.2,
            phone: r.3,
            minor: r.4,
            unit: r.5,
            scale: r.6,
            number: r.7,
            date: r.8,
        }
    }
}

/// The documents of one event that still need a message. `$1` is today, `$2` the last day of "due
/// soon", `$3` the moment the event was switched on.
fn due_query(ctx: &Ctx, event: &str) -> Result<String> {
    let party = sql::table(ctx, "party", "party")?;
    let sms = sql::table(ctx, "party", "sms")?;
    let optout = sql::table(ctx, "party", "sms_optout")?;
    let unit = sql::table(ctx, "ledger", "unit")?;
    let invoice = sql::table(ctx, "trade", "invoice")?;
    let fresh = "d.created_at >= $3::timestamptz and d.created_at > now() - interval '2 days'";
    let (reference, from, amount, unit_id, number, date, filter) = match event {
        "invoice" => (
            "'invoice:' || d.id::text",
            format!("{invoice} d"),
            "case when d.owed_unit is null then d.total_minor else d.doc_total_minor end"
                .to_string(),
            "coalesce(d.owed_unit, d.unit)".to_string(),
            "d.number::text",
            "d.date::text",
            format!("d.kind = 'sale' and d.state = 'posted' and d.replaces is null and {fresh}"),
        ),
        "payment" => (
            "'payment:' || d.id::text",
            format!("{} d", sql::table(ctx, "money", "payment")?),
            "d.amount_minor".to_string(),
            "d.unit".to_string(),
            "d.number::text",
            "d.date::text",
            format!("d.kind = 'receipt' and d.state = 'posted' and {fresh}"),
        ),
        "due_soon" | "overdue" => {
            let plan = sql::table(ctx, "money", "instalment_plan")?;
            let window = if event == "due_soon" {
                "d.due_date >= $1::date and d.due_date <= $2::date"
            } else {
                // only debts that fell due lately: switching this on must not flood old ones
                "d.due_date < $1::date and d.due_date >= $1::date - 30"
            };
            let open = open_sql(ctx)?;
            (
                if event == "due_soon" {
                    "'due_soon:' || d.id::text"
                } else {
                    "'overdue:' || d.id::text"
                },
                format!("{invoice} d"),
                open.clone(),
                "coalesce(d.owed_unit, d.unit)".to_string(),
                "d.number::text",
                "d.due_date::text",
                format!(
                    "d.kind = 'sale' and d.state = 'posted' and {window} and {open} > 0 \
                     and not exists (select 1 from {plan} pl where pl.invoice = d.id \
                                     and pl.state = 'active' and pl.archived_at is null)"
                ),
            )
        }
        "cheque_due" => (
            "'cheque_due:' || d.id::text",
            format!("{} d", sql::table(ctx, "money", "cheque")?),
            "d.amount_minor".to_string(),
            "d.unit".to_string(),
            "d.number::text",
            "d.due_date::text",
            "d.direction = 'received' and d.status in ('on_hand','deposited') \
             and d.due_date >= $1::date and d.due_date <= $2::date"
                .to_string(),
        ),
        "instalment_due" => {
            let plan = sql::table(ctx, "money", "instalment_plan")?;
            (
                "'instalment:' || d.id::text || ':' || d.due_date::text",
                format!(
                    "{} d join {plan} pl on pl.id = d.plan and pl.state = 'active' \
                     and pl.archived_at is null",
                    sql::table(ctx, "money", "instalment")?
                ),
                "d.principal_minor + coalesce(d.interest_minor, 0) - coalesce(d.paid_part_minor, 0) \
                 - coalesce(d.returned_minor, 0)"
                    .to_string(),
                "pl.unit".to_string(),
                "pl.invoice_number::text",
                "d.due_date::text",
                "d.state = 'open' and d.due_date <= $2::date and d.due_date >= $1::date - 30"
                    .to_string(),
            )
        }
        _ => (
            "'birthday:' || p.id::text || ':' || left($1, 4)",
            format!("{party} d"),
            "null".to_string(),
            "null::uuid".to_string(),
            "null",
            "null",
            "to_char(d.birth_date, 'MM-DD') = substr($1, 6)".to_string(),
        ),
    };
    let party_of = match event {
        "birthday" => "d.id",
        "instalment_due" => "pl.party",
        _ => "d.party",
    };
    Ok(format!(
        "select {reference} as reference, p.id::text as party, p.name::text as name, \
                btrim(p.phone) as phone, ({amount})::text as minor, u.code::text as unit, \
                u.scale::int8 as scale, {number} as number, {date} as date \
         from {from} \
         join {party} p on p.id = {party_of} and p.archived_at is null \
         left join {unit} u on u.id = {unit_id} \
         where d.archived_at is null and {filter} \
           and coalesce(btrim(p.phone), '') <> '' \
           and not exists (select 1 from {optout} o where o.party = p.id and o.off \
                           and o.archived_at is null) \
           and not exists (select 1 from {sms} s where s.ref = {reference}) \
           and $1 <> '' and $2 <> '' and $3 <> '' \
         order by 1 limit 200"
    ))
}

async fn create_due(ctx: &Ctx, shop: &Shop, cfg: &Config) -> Result<i64> {
    let today = clock::today(ctx).await?;
    let mut tx = sql::read_tx(ctx).await?;
    let until: String = sqlx::query_scalar("select ($1::date + $2::int)::text")
        .bind(&today)
        .bind(i32::try_from(cfg.days_before).unwrap_or(3))
        .fetch_one(tx.conn())
        .await?;
    tx.commit().await?;
    let mut made = 0;
    for event in EVENTS {
        if matches!(event, "approved" | "rejected" | "otp") {
            continue;
        }
        let t = template(ctx, event).await?;
        if !t.active {
            continue;
        }
        let since = if t.since.is_empty() {
            "infinity"
        } else {
            &t.since
        };
        let query = due_query(ctx, event)?;
        let mut tx = sql::read_tx(ctx).await?;
        let found: Vec<DueRow> = sqlx::query_as(sqlx::AssertSqlSafe(query))
            .bind(&today)
            .bind(&until)
            .bind(since)
            .fetch_all(tx.conn())
            .await?;
        tx.commit().await?;
        let body = if t.body.is_empty() {
            default_body(event, lang(&shop.preset))
        } else {
            &t.body
        };
        for d in found.into_iter().map(Due::from) {
            let Ok(party) = Uuid::parse_str(&d.party) else {
                continue;
            };
            let money = d
                .minor
                .as_deref()
                .and_then(|m| m.split('.').next())
                .and_then(|m| m.parse::<i128>().ok())
                .map(|m| {
                    amount(
                        m,
                        d.scale.unwrap_or(0),
                        d.unit.as_deref().unwrap_or_default(),
                        lang(&shop.preset),
                    )
                });
            let vars = [
                ("name", d.name.clone()),
                ("shop", shop.name.clone()),
                ("amount", money.unwrap_or_default()),
                ("number", d.number.clone().unwrap_or_default()),
                (
                    "date",
                    day(d.date.as_deref().unwrap_or_default(), &shop.preset),
                ),
            ];
            let (message, used) = render(body, &vars);
            let row = Row {
                party: Some(party),
                phone: &d.phone,
                body: &message,
                event,
                reference: Some(&d.reference),
                vars: &pack(&used, &vars),
                auto: true,
            };
            if write(ctx, shop, row).await? {
                made += 1;
            }
        }
    }
    Ok(made)
}

/// Messages still to go (or failed and open to a retry) that no longer apply are cancelled: the
/// debt, instalment or cheque is settled, the document was reversed, or the overdue reminder has
/// overtaken the due-soon one.
async fn drop_stale(ctx: &Ctx) -> Result<()> {
    let sms = sql::table(ctx, "party", "sms")?;
    let invoice = sql::table(ctx, "trade", "invoice")?;
    let payment = sql::table(ctx, "money", "payment")?;
    let cheque = sql::table(ctx, "money", "cheque")?;
    let instalment = sql::table(ctx, "money", "instalment")?;
    let plan = sql::table(ctx, "money", "instalment_plan")?;
    let open = open_sql(ctx)?;
    let key = "split_part(s.ref, ':', 2)";
    let mut tx = sql::read_tx(ctx).await?;
    let stale: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select s.id::text from {sms} s \
         where s.status in ('queued','failed') and s.archived_at is null and ( \
           ((s.ref like 'due_soon:%' or s.ref like 'overdue:%') \
            and exists (select 1 from {invoice} d where d.id::text = {key} \
                        and (d.state <> 'posted' or {open} <= 0))) \
           or (s.ref like 'due_soon:%' and exists (select 1 from {sms} n \
                        where n.ref = 'overdue:' || {key})) \
           or (s.ref like 'invoice:%' and not exists (select 1 from {invoice} d \
                        where d.id::text = {key} and d.state = 'posted')) \
           or (s.ref like 'payment:%' and not exists (select 1 from {payment} d \
                        where d.id::text = {key} and d.state = 'posted')) \
           or (s.ref like 'cheque_due:%' and not exists (select 1 from {cheque} c \
                        where c.id::text = {key} and c.status in ('on_hand','deposited') \
                          and c.archived_at is null)) \
           or (s.ref like 'instalment:%' and not exists (select 1 from {instalment} i \
                        join {plan} pl on pl.id = i.plan and pl.state = 'active' \
                          and pl.archived_at is null \
                        where i.id::text = {key} and i.state = 'open' and i.archived_at is null \
                          and i.due_date::text = split_part(s.ref, ':', 3)))) \
         limit 500"
    )))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    for id in stale.iter().filter_map(|s| Uuid::parse_str(s).ok()) {
        match set(ctx, id, json!({ "status": "cancelled" })).await {
            // another run got there first
            Err(e) if !st::is_stale(&e) => return Err(e),
            _ => {}
        }
    }
    Ok(())
}

/// Changes a message, whatever its version is now.
async fn set(ctx: &Ctx, id: Uuid, patch: Value) -> Result<()> {
    let current = st::get(ctx, APP, "sms", id).await?;
    st::update(
        ctx,
        APP,
        "sms",
        id,
        st::version_of(&current),
        &st::rec(patch),
        &[],
    )
    .await?;
    Ok(())
}

/// Hands one message to the panel: a waiting one, or with `manual` a failed one again. It is
/// claimed first, so two runs cannot send it twice, and it is "sent" only when the panel answered
/// with a receipt. Returns the status it ended with.
async fn deliver(
    ctx: &Ctx,
    shop: &Shop,
    cfg: &Config,
    id: Uuid,
    manual: bool,
) -> Result<&'static str> {
    let row = st::get(ctx, APP, "sms", id).await?;
    let s = |k: &str| st::str_of(&row, k).unwrap_or_default().to_string();
    // another run has it or is done with it
    if !(s("status") == "queued" || manual && s("status") == "failed") {
        return Ok("sending");
    }
    let party = Uuid::parse_str(&s("party")).ok();
    let mut phone = s("phone");
    if let Some(p) = party {
        if opted_out(ctx, p).await? {
            set(ctx, id, json!({ "status": "cancelled" })).await?;
            return Ok("cancelled");
        }
        // an automatic text goes to the contact's number, which may have been corrected since;
        // one written by hand keeps the number the user chose
        if manual && !s("event").is_empty() {
            let contact = st::get(ctx, APP, "party", p).await?;
            if let Some(now) = st::str_of(&contact, "phone")
                .map(str::trim)
                .filter(|n| !n.is_empty())
            {
                phone = now.to_string();
            }
        }
    }
    let claimed = st::update(
        ctx,
        APP,
        "sms",
        id,
        st::version_of(&row),
        &st::rec(json!({ "status": "sending", "phone": phone })),
        &[],
    )
    .await;
    match claimed {
        Ok(_) => {}
        Err(e) if st::is_stale(&e) => return Ok("sending"),
        Err(e) => return Err(e),
    }
    let Some(to) = mobile(&shop.preset, &phone) else {
        set(ctx, id, json!({ "status": "failed", "error": "bad_phone" })).await?;
        return Ok("failed");
    };
    let event = s("event");
    let t = if event.is_empty() {
        Template::default()
    } else {
        template(ctx, &event).await?
    };
    let vars: Vec<(String, String)> = serde_json::from_str(&s("vars")).unwrap_or_default();
    let message = outgoing(to, s("body"), &t, &vars);
    let (status, patch) = match smsgw_live::send(&cfg.account(), &message).await {
        Ok(receipt) => {
            let today = clock::today(ctx).await?;
            (
                "sent",
                json!({ "status": "sent", "error": "", "answer": receipt,
                              "sent_on": today }),
            )
        }
        // never reached the panel: it waits for the next run
        Err(Failure::Offline) => ("queued", json!({ "status": "queued", "error": "offline" })),
        Err(Failure::Unreachable) => (
            "failed",
            json!({ "status": "failed", "error": "no_answer" }),
        ),
        Err(Failure::Rejected(answer)) => (
            "failed",
            json!({ "status": "failed", "error": "rejected", "answer": answer }),
        ),
    };
    set(ctx, id, patch).await?;
    Ok(status)
}

async fn ids(ctx: &Ctx, filter: &str) -> Result<Vec<Uuid>> {
    let sms = sql::table(ctx, "party", "sms")?;
    let mut tx = sql::read_tx(ctx).await?;
    let found: Vec<String> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select s.id::text from {sms} s where s.archived_at is null and {filter} \
         order by s.created_at limit 50"
    )))
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    Ok(found
        .iter()
        .filter_map(|s| Uuid::parse_str(s).ok())
        .collect())
}

/// `sb_party.sms.sweep`: writes the messages that are due now and, inside the allowed hours, hands
/// the waiting automatic ones to the panel. Run by the job and when the messages screen opens.
pub async fn sweep(ctx: &Ctx, _input: Value) -> Result<Value> {
    let (mut made, mut sent, mut failed) = (0_i64, 0_i64, 0_i64);
    if shop(ctx).await? {
        let shop = Shop::load(ctx).await?;
        let cfg = sms_config::load(ctx)?;
        made = create_due(ctx, &shop, &cfg).await?;
        drop_stale(ctx).await?;
        // a send cut off by a restart: nobody knows whether it went
        for id in ids(
            ctx,
            "s.status = 'sending' and s.updated_at < now() - interval '10 minutes'",
        )
        .await?
        {
            set(ctx, id, json!({ "status": "failed", "error": "no_answer" })).await?;
        }
        let mut tx = sql::read_tx(ctx).await?;
        let hour: i32 = sqlx::query_scalar("select extract(hour from now() at time zone $1)::int4")
            .bind(&shop.zone)
            .fetch_one(tx.conn())
            .await?;
        tx.commit().await?;
        if cfg.ready() && (cfg.from_hour..cfg.to_hour).contains(&i64::from(hour)) {
            // older ones are left for the owner to decide, so a panel added later floods nobody
            for id in ids(
                ctx,
                "s.status = 'queued' and s.auto and s.created_at > now() - interval '2 days'",
            )
            .await?
            {
                match deliver(ctx, &shop, &cfg, id, false).await? {
                    "sent" => sent += 1,
                    "failed" => failed += 1,
                    // offline: no point trying the rest now
                    "queued" => break,
                    _ => {}
                }
            }
        }
    }
    Ok(json!({ "created": made, "sent": sent, "failed": failed }))
}

fn id_in(input: &Value, key: &str) -> Result<Uuid> {
    text(input, key)
        .and_then(|v| Uuid::parse_str(&v).ok())
        .ok_or_else(|| field_err(key, "validation", "a record id is needed"))
}

async fn ready(ctx: &Ctx) -> Result<(Shop, Config)> {
    let cfg = sms_config::load(ctx)?;
    if !cfg.ready() {
        return Err(field_err(
            "provider",
            "sms.not_configured",
            "no SMS panel is set up and switched on",
        ));
    }
    Ok((Shop::load(ctx).await?, cfg))
}

/// `sb_party.sms.send` `{id}`: sends a waiting or failed message now, at any hour.
pub async fn send(ctx: &Ctx, input: Value) -> Result<Value> {
    let id = id_in(&input, "id")?;
    let (shop, cfg) = ready(ctx).await?;
    drop_stale(ctx).await?;
    let row = st::get(ctx, APP, "sms", id).await?;
    // a code's row has no code to send again
    if st::str_of(&row, "event") == Some("otp")
        || !matches!(st::str_of(&row, "status"), Some("queued" | "failed"))
    {
        return Err(field_err(
            "status",
            "party.sms_not_queued",
            "this message is not waiting any more",
        ));
    }
    if let Some(p) = st::uuid_of(&row, "party")
        && opted_out(ctx, p).await?
    {
        return Err(field_err(
            "status",
            "party.sms_opted_out",
            "this contact asked for no messages",
        ));
    }
    let status = deliver(ctx, &shop, &cfg, id, true).await?;
    Ok(json!({ "status": status }))
}

/// `sb_party.sms.test` `{phone, key?}`: one message to a number the owner typed; with `key`, that
/// event's own text and pattern with example values.
pub async fn test(ctx: &Ctx, input: Value) -> Result<Value> {
    let (shop, cfg) = ready(ctx).await?;
    let phone = text(&input, "phone").unwrap_or_default();
    let Some(to) = mobile(&shop.preset, &phone) else {
        return Err(field_err(
            "phone",
            "sms.bad_phone",
            "this is not a mobile number",
        ));
    };
    let message = match text(&input, "key").filter(|k| !k.is_empty()) {
        Some(key) => {
            if !EVENTS.contains(&key.as_str()) {
                return Err(field_err("key", "validation", "unknown event"));
            }
            let t = template(ctx, &key).await?;
            let all = example(ctx, &shop).await?;
            let body = if t.body.is_empty() {
                default_body(&key, lang(&shop.preset))
            } else {
                &t.body
            };
            let (body, used) = render(body, &all);
            outgoing(to, body, &t, &pack(&used, &all))
        }
        None => {
            let body = match lang(&shop.preset) {
                "fa" => format!("پیام آزمایشی از {}", shop.name),
                "ckb" => format!("نامەی تاقیکردنەوە لە {}", shop.name),
                _ => format!("Test message from {}", shop.name),
            };
            outgoing(to, body, &Template::default(), &[])
        }
    };
    let mut account = cfg.account();
    // the owner's own number is no customer
    account.phonebook.clear();
    let (status, error, answer) = match smsgw_live::send(&account, &message).await {
        Ok(receipt) => ("sent", "", receipt),
        Err(Failure::Offline) => ("failed", "offline", String::new()),
        Err(Failure::Unreachable) => ("failed", "no_answer", String::new()),
        Err(Failure::Rejected(answer)) => ("failed", "rejected", answer),
    };
    Ok(json!({ "status": status, "error": error, "answer": answer }))
}

/// `sb_party.sms.events` -> every event with its settings, ready text and a preview.
pub async fn events(ctx: &Ctx, _input: Value) -> Result<Value> {
    let shop = Shop::load(ctx).await?;
    let mut out = Vec::new();
    for event in EVENTS {
        let t = template(ctx, event).await?;
        out.push(json!({
            "key": event,
            "on": t.active,
            "body": t.body,
            "default_body": default_body(event, lang(&shop.preset)),
            "pattern": t.pattern,
            "slots": slots_of(&t.slots)
                .into_iter()
                .map(|(k, v)| (k, Value::String(v)))
                .collect::<serde_json::Map<_, _>>(),
        }));
    }
    Ok(Value::Array(out))
}

/// The `slots` of a save: at most ten of the pattern's names, each for one of our values.
fn slots_in(input: &Value) -> Result<String> {
    let Some(map) = input["slots"].as_object() else {
        return Ok(String::new());
    };
    let mut out = serde_json::Map::new();
    for (theirs, ours) in map {
        let ours = ours.as_str().unwrap_or_default();
        let theirs = theirs.trim();
        if theirs.is_empty() || ours.is_empty() {
            continue;
        }
        if !WORDS.iter().any(|(k, _)| *k == ours) {
            return Err(field_err("slots", "validation", "unknown value"));
        }
        out.insert(theirs.to_string(), json!(ours));
    }
    let text = if out.is_empty() {
        String::new()
    } else {
        Value::Object(out).to_string()
    };
    if text.chars().count() > 500 {
        return Err(field_err("slots", "validation", "too long"));
    }
    Ok(text)
}

/// `sb_party.sms.event_save` `{key, on, body, pattern, slots?}`.
pub async fn event_save(ctx: &Ctx, input: Value) -> Result<Value> {
    let key = text(&input, "key").unwrap_or_default();
    if !EVENTS.contains(&key.as_str()) {
        return Err(field_err("key", "validation", "unknown event"));
    }
    let body = text(&input, "body").unwrap_or_default().trim().to_string();
    let pattern = text(&input, "pattern")
        .unwrap_or_default()
        .trim()
        .to_string();
    if body.chars().count() > 600 {
        return Err(field_err("body", "validation", "the message is too long"));
    }
    if pattern.chars().count() > 120 {
        return Err(field_err("pattern", "validation", "too long"));
    }
    let on = input["on"].as_bool().unwrap_or(false);
    let t = template(ctx, &key).await?;
    let mut patch = json!({ "key": key, "body": body, "pattern": pattern, "active": on });
    let mut slots = t.slots.clone();
    if input.get("slots").is_some() {
        slots = slots_in(&input)?;
        patch["slots"] = json!(slots);
    }
    if on && key == "otp" {
        carries_code(ctx, &body, &slots).await?;
    }
    if on && !t.active {
        patch["since"] = json!(
            time::OffsetDateTime::now_utc()
                .format(&time::format_description::well_known::Rfc3339)
                .unwrap_or_default()
        );
    }
    match t.id {
        Some((id, version)) => {
            st::update(ctx, APP, "sms_template", id, version, &st::rec(patch), &[]).await?;
        }
        None => {
            st::create(ctx, APP, "sms_template", &st::rec(patch), &[]).await?;
        }
    }
    Ok(json!({ "ok": true }))
}

/// A sign-up code text that does not carry the code would lock every new customer out.
async fn carries_code(ctx: &Ctx, body: &str, slots: &str) -> Result<()> {
    let body = if body.is_empty() {
        default_body("otp", lang(&Shop::load(ctx).await?.preset))
    } else {
        body
    };
    let in_text = !render(body, &[("code", String::new())]).1.is_empty();
    let slots = slots_of(slots);
    let in_pattern = slots.is_empty() || slots.iter().any(|(_, ours)| ours == "code");
    if in_text && in_pattern {
        return Ok(());
    }
    Err(field_err(
        if in_text { "slots" } else { "body" },
        "party.sms_no_code",
        "the sign-up code message must carry the code",
    ))
}

/// Every value of a message, taken from the newest sale or made up, for a preview or a test.
async fn example(ctx: &Ctx, shop: &Shop) -> Result<Vec<(&'static str, String)>> {
    let invoice = sql::table(ctx, "trade", "invoice")?;
    let party = sql::table(ctx, "party", "party")?;
    let unit = sql::table(ctx, "ledger", "unit")?;
    let mut tx = sql::read_tx(ctx).await?;
    let found: Option<DueRow> = sqlx::query_as(sqlx::AssertSqlSafe(format!(
        "select '' as reference, p.id::text as party, p.name::text as name, '' as phone, \
                (case when d.owed_unit is null then d.total_minor else d.doc_total_minor end)::text \
                as minor, u.code::text as unit, u.scale::int8 as scale, \
                d.number::text as number, coalesce(d.due_date, d.date)::text as date \
         from {invoice} d join {party} p on p.id = d.party \
         left join {unit} u on u.id = coalesce(d.owed_unit, d.unit) \
         where d.kind = 'sale' and d.state = 'posted' and d.archived_at is null \
         order by d.created_at desc limit 1"
    )))
    .fetch_optional(tx.conn())
    .await?;
    tx.commit().await?;
    let lang = lang(&shop.preset);
    let sample = found.map(Due::from).unwrap_or_else(|| Due {
        reference: String::new(),
        party: String::new(),
        name: match lang {
            "fa" => "سارا احمدی",
            "ckb" => "سارا ئەحمەد",
            _ => "Sara Ahmad",
        }
        .into(),
        phone: String::new(),
        minor: Some("250000".into()),
        unit: Some(if shop.preset == "iran" { "IRT" } else { "IQD" }.into()),
        scale: Some(0),
        number: Some("1024".into()),
        date: None,
    });
    let date = match sample.date {
        Some(d) => d,
        None => clock::today(ctx).await?,
    };
    let minor = sample
        .minor
        .as_deref()
        .and_then(|m| m.split('.').next())
        .and_then(|m| m.parse().ok())
        .unwrap_or(0);
    Ok(vec![
        ("name", sample.name),
        ("shop", shop.name.clone()),
        (
            "amount",
            amount(
                minor,
                sample.scale.unwrap_or(0),
                sample.unit.as_deref().unwrap_or_default(),
                lang,
            ),
        ),
        ("number", sample.number.unwrap_or_default()),
        ("date", day(&date, &shop.preset)),
        ("code", "123456".to_string()),
    ])
}

/// `sb_party.sms.preview` `{key, body}`: the text as the newest customer would get it.
pub async fn preview(ctx: &Ctx, input: Value) -> Result<Value> {
    let shop = Shop::load(ctx).await?;
    let key = text(&input, "key").unwrap_or_default();
    let body = text(&input, "body").unwrap_or_default();
    let vars = example(ctx, &shop).await?;
    let lang = lang(&shop.preset);
    let body = if body.trim().is_empty() {
        default_body(&key, lang)
    } else {
        body.as_str()
    };
    Ok(json!({ "text": render(body, &vars).0 }))
}

/// `sb_party.sms.log` `{status?, offset?, limit?}` -> `{rows, total}`, newest first. `status` is
/// `waiting`, `sent` or `failed`; without it everything is listed.
pub async fn log(ctx: &Ctx, input: Value) -> Result<Value> {
    let statuses: &str = match text(&input, "status").as_deref() {
        Some("waiting") => "s.status in ('queued','sending')",
        Some("sent") => "s.status = 'sent'",
        Some("failed") => "s.status = 'failed'",
        _ => "true",
    };
    let limit = input["limit"].as_i64().unwrap_or(50).clamp(1, 200);
    let offset = input["offset"].as_i64().unwrap_or(0).max(0);
    let sms = sql::table(ctx, "party", "sms")?;
    let party = sql::table(ctx, "party", "party")?;
    let optout = sql::table(ctx, "party", "sms_optout")?;
    let (_, preset) = zone_and_preset(ctx).await?;
    let mut tx = sql::read_tx(ctx).await?;
    let total: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select count(*) from {sms} s where s.archived_at is null and {statuses}"
    )))
    .fetch_one(tx.conn())
    .await?;
    let rows: Vec<sqlx::types::Json<Value>> = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select json_build_object('id', s.id, 'party_id', coalesce(s.party::text, ''), 'party_name', coalesce(p.name, ''), \
                'phone', s.phone, 'body', s.body, 'status', s.status, \
                'event', coalesce(s.event, ''), 'error', coalesce(s.error, ''), \
                'answer', coalesce(s.answer, ''), 'created_at', s.created_at, \
                'sent_on', coalesce(s.sent_on::text, ''), \
                'opted_out', exists (select 1 from {optout} o where o.party = s.party and o.off \
                                     and o.archived_at is null)) \
         from {sms} s left join {party} p on p.id = s.party \
         where s.archived_at is null and {statuses} \
         order by s.created_at desc, s.id desc limit $1 offset $2"
    )))
    .bind(limit)
    .bind(offset)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let rows: Vec<Value> = rows
        .into_iter()
        .map(|r| {
            let mut row = r.0;
            let intl = row["phone"]
                .as_str()
                .and_then(|p| mobile(&preset, p))
                .map(|(_, i)| i)
                .unwrap_or_default();
            row["international"] = json!(intl);
            row
        })
        .collect();
    Ok(json!({ "rows": rows, "total": total }))
}

/// `sb_party.sms.opt_state` `{party_id}` -> `{off}`: whether this contact gets no messages.
pub async fn opt_state(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_in(&input, "party_id")?;
    Ok(json!({ "off": opted_out(ctx, party).await? }))
}

/// `sb_party.sms.opt_out` `{party_id, off}`: never (or again) send this contact a message.
pub async fn opt_out(ctx: &Ctx, input: Value) -> Result<Value> {
    let party = id_in(&input, "party_id")?;
    let off = input["off"].as_bool().unwrap_or(true);
    let found = st::find_one(
        ctx,
        APP,
        "sms_optout",
        json!({ "party": party.to_string() }),
    )
    .await?;
    match found {
        Some(r) => {
            st::update(
                ctx,
                APP,
                "sms_optout",
                st::id_of(&r)?,
                st::version_of(&r),
                &st::rec(json!({ "off": off })),
                &[],
            )
            .await?;
        }
        None => {
            let record = st::rec(json!({ "party": party.to_string(), "off": off }));
            st::create(ctx, APP, "sms_optout", &record, &[]).await?;
        }
    }
    if off {
        let sms = ids(ctx, &format!("s.status = 'queued' and s.party = '{party}'")).await?;
        for id in sms {
            set(ctx, id, json!({ "status": "cancelled" })).await?;
        }
    }
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mobiles_are_checked_by_country() {
        let iran = |p| mobile("iran", p).map(|m| m.0);
        assert_eq!(iran("۰۹۳۵ ۰۰۰ ۰۰۰۱"), Some("09350000001".into()));
        assert_eq!(iran("+98 935-000-0001"), Some("09350000001".into()));
        assert_eq!(iran("02188000000"), None);
        assert_eq!(iran("0935000"), None);
        assert_eq!(
            mobile("krg", "07700000001"),
            Some(("009647700000001".into(), "+9647700000001".into()))
        );
        assert_eq!(mobile("krg", "09350000001"), None);
        assert!(mobile("generic", "+4915100000001").is_some());
    }

    #[test]
    fn a_pattern_takes_its_own_names() {
        let all = [("name", "Sara".to_string()), ("shop", "Test".to_string())];
        let (_, used) = render("{name}", &all);
        let stored = pack(&used, &all);
        let owned = |v: &[(&str, &str)]| {
            v.iter()
                .map(|(a, b)| ((*a).to_string(), (*b).to_string()))
                .collect::<Vec<_>>()
        };
        // without names of its own, only what the text used
        assert_eq!(pattern_values(&stored, &[]), owned(&[("name", "Sara")]));
        let slots = slots_of(r#"{"2":"name","1":"shop","x":"amount"}"#);
        assert_eq!(
            pattern_values(&stored, &slots),
            owned(&[("1", "Test"), ("2", "Sara")])
        );
    }

    #[test]
    fn texts_take_values_in_any_of_the_words() {
        let vars = [("name", "Sara".to_string()), ("amount", "5".to_string())];
        let (text, used) = render("{نام}: {amount} {name} {other}", &vars);
        assert_eq!(text, "Sara: 5 Sara {other}");
        assert_eq!(used.len(), 2);
        assert_eq!(amount(1_234_567, 2, "USD", "fa"), "12,345.67 دلار");
        assert_eq!(amount(5, 0, "IQD", "en"), "5 IQD");
        assert_eq!(day("2026-03-21", "iran"), "1405/01/01");
    }
}

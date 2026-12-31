//! The page as server-rendered HTML: one style sheet, one tiny script, nothing from elsewhere.

use sarbast_posting::jalali::to_jalali;
use sarbast_posting::st;
use serde_json::Value;
use sotun_store::Record;
use time::{Date, Month};

use crate::public::{ClaimForm, Invoice, Line, Money, Payment, Shop, SignUpForm, Unit};
use crate::text::{LANGS, Lang};

pub(crate) const CSS: &str = include_str!("page.css");
pub(crate) const JS: &str = include_str!("page.js.txt");

pub(crate) fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(c),
        }
    }
    out
}

/// A whole document. `here` is the page's own path, for the language switch.
pub(crate) fn document(l: Lang, title: &str, here: &str, body: &str) -> String {
    let dir = if l.rtl() { "rtl" } else { "ltr" };
    let mut langs = String::new();
    if !here.is_empty() {
        for (code, name) in LANGS {
            if code != l.0 {
                langs.push_str(&format!(
                    "<a href=\"{here}?l={code}\" lang=\"{code}\">{name}</a>"
                ));
            }
        }
    }
    format!(
        "<!doctype html><html lang=\"{}\" dir=\"{dir}\"><head><meta charset=\"utf-8\">\
         <meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">\
         <meta name=\"robots\" content=\"noindex,nofollow\"><meta name=\"referrer\" content=\"no-referrer\">\
         <link rel=\"icon\" href=\"data:,\"><title>{}</title><style>{CSS}</style></head>\
         <body><main>{body}<nav>{langs}</nav></main><script>{JS}</script></body></html>",
        l.0,
        esc(title),
    )
}

/// `YYYY-MM-DD` in the shop's calendar and the language's digits.
pub(crate) fn date(l: Lang, jalali: bool, iso: &str) -> String {
    let parsed = iso.get(..10).and_then(|s| {
        let mut p = s.split('-');
        let y = p.next()?.parse::<i32>().ok()?;
        let m = Month::try_from(p.next()?.parse::<u8>().ok()?).ok()?;
        Date::from_calendar_date(y, m, p.next()?.parse().ok()?).ok()
    });
    let Some(d) = parsed else {
        return esc(iso);
    };
    let (y, m, day) = if jalali {
        to_jalali(d)
    } else {
        (
            i64::from(d.year()),
            i64::from(u8::from(d.month())),
            i64::from(d.day()),
        )
    };
    l.digits(&format!("{y}/{m:02}/{day:02}"))
}

/// A number with its currency, kept together in a right-to-left line.
pub(crate) fn amount(l: Lang, minor: i128, unit: &Unit) -> String {
    format!(
        "<bdi>{} {}</bdi>",
        l.number(minor, unit.scale),
        esc(&l.unit(&unit.code))
    )
}

fn header(shop: &Shop) -> String {
    let contact: Vec<String> = [&shop.phone, &shop.address]
        .iter()
        .filter(|s| !s.is_empty())
        .map(|s| format!("<bdi>{}</bdi>", esc(s)))
        .collect();
    let logo = if shop.logo.is_empty() {
        String::new()
    } else {
        format!("<img class=\"logo\" src=\"{}\" alt=\"\">", esc(&shop.logo))
    };
    format!(
        "<header>{logo}<h1>{}</h1><div class=\"dim\">{}</div></header>",
        esc(&shop.name),
        contact.join(" · ")
    )
}

/// The page with a heading and one sentence: a dead link, too many tries.
pub(crate) fn message(l: Lang, title: &str, help: &str) -> String {
    let help = if help.is_empty() {
        String::new()
    } else {
        format!("<p>{}</p>", l.t(help))
    };
    let body = format!("<h1>{}</h1>{help}", l.t(title));
    document(l, &l.t(title), "", &body)
}

pub(crate) struct Open<'a> {
    pub invoice: &'a Invoice,
    /// Claims already waiting for it.
    pub waiting: i128,
}

pub(crate) struct Statement {
    pub unit: Unit,
    pub data: Value,
}

pub(crate) struct Account<'a> {
    pub shop: &'a Shop,
    pub name: &'a str,
    /// `/c/<token>`.
    pub base: &'a str,
    pub preview: bool,
    pub balances: &'a [(Unit, i128)],
    pub invoices: &'a [Invoice],
    pub open: Vec<Open<'a>>,
    pub payments: &'a [Payment],
    pub claims: &'a [Record],
    pub statements: &'a [Statement],
    pub money: &'a Money,
    pub today: String,
    /// The invoice chosen with "I paid this".
    pub pay: Option<&'a str>,
    pub sent: bool,
    pub refused: Option<(&'static str, &'a ClaimForm)>,
}

fn kind_key(kind: &str) -> String {
    format!("kind_{kind}")
}

fn balances_html(l: Lang, a: &Account<'_>) -> String {
    let mut out = String::new();
    let all_settled = a.balances.iter().all(|(_, v)| *v == 0);
    for (unit, v) in a.balances {
        let text = match v.signum() {
            1 => l.with("owe", "amount", &amount(l, *v, unit)),
            -1 => l.with("owed", "amount", &amount(l, -*v, unit)),
            _ if all_settled => l.t("settled"),
            _ => l.with("settled_in", "unit", &esc(&l.unit(&unit.code))),
        };
        let class = match v.signum() {
            1 => "bad",
            _ => "good",
        };
        out.push_str(&format!("<div class=\"card big {class}\">{text}</div>"));
        if all_settled {
            break;
        }
    }
    out
}

fn open_html(l: Lang, a: &Account<'_>) -> String {
    let mut out = String::new();
    for o in &a.open {
        let inv = o.invoice;
        let waiting = if o.waiting > 0 {
            let amount = amount(l, o.waiting, &inv.unit);
            format!(
                "<div class=\"dim\">{}</div>",
                l.with("waiting_review", "amount", &amount)
            )
        } else {
            String::new()
        };
        let pay = if a.preview || o.waiting >= inv.remaining() {
            String::new()
        } else {
            format!(
                "<a class=\"act\" href=\"{}?l={}&amp;pay={}#pay\">{}</a>",
                a.base,
                l.0,
                inv.id,
                l.t("i_paid_this")
            )
        };
        out.push_str(&format!(
            "<div class=\"card\"><div class=\"row\"><b>{}</b><span class=\"dim\">{}</span></div>\
             <div class=\"row\"><span>{}: <b>{}</b></span><span class=\"dim\">{}: {}</span></div>{waiting}\
             <div class=\"row\"><a class=\"act\" href=\"{}/i/{}?l={}\">{}</a>{pay}</div></div>",
            l.with("number", "n", &l.digits(&esc(&inv.number))),
            date(l, a.shop.jalali, &inv.date),
            l.t("remaining"),
            amount(l, inv.remaining(), &inv.unit),
            l.t("total"),
            amount(l, inv.total, &inv.unit),
            a.base,
            inv.id,
            l.0,
            l.with("invoice", "n", &l.digits(&esc(&inv.number))),
        ));
    }
    out
}

fn form_html(l: Lang, a: &Account<'_>) -> String {
    let empty = ClaimForm::default();
    let (error, form) = a.refused.map_or((None, &empty), |(e, f)| (Some(e), f));
    let chosen = if error.is_some() {
        Some(form.invoice.as_str())
    } else {
        a.pay
    };
    let mut options = String::new();
    let mut prefill = None;
    for o in &a.open {
        let inv = o.invoice;
        let left = (inv.remaining() - o.waiting).max(0);
        if inv.kind != "sale" || left == 0 {
            continue;
        }
        let selected = chosen == Some(inv.id.to_string().as_str());
        if selected {
            prefill = Some((left, inv.unit.clone()));
        }
        options.push_str(&format!(
            "<option value=\"{}\"{}>{} – {} {}</option>",
            inv.id,
            if selected { " selected" } else { "" },
            l.with("number", "n", &l.digits(&esc(&inv.number))),
            l.number(left, inv.unit.scale),
            esc(&l.unit(&inv.unit.code)),
        ));
    }
    for (unit, v) in a.balances {
        if *v > 0 {
            options.push_str(&format!(
                "<option value=\"@{}\"{}>{}</option>",
                esc(&unit.code),
                if chosen.is_none_or(str::is_empty) && form.unit == unit.code {
                    " selected"
                } else {
                    ""
                },
                l.with("f_general", "unit", &esc(&l.unit(&unit.code))),
            ));
        }
    }
    if options.is_empty() {
        return String::new();
    }
    let typed = if error.is_some() {
        form.amount.clone()
    } else {
        prefill.map_or_else(String::new, |(v, u)| l.number(v, u.scale))
    };
    let methods: String = ["transfer", "card", "cash", "cheque"]
        .iter()
        .map(|m| {
            let sel = if form.method == *m { " selected" } else { "" };
            format!(
                "<option value=\"{m}\"{sel}>{}</option>",
                l.t(&format!("m_{m}"))
            )
        })
        .collect();
    let day = |typed: &str, fallback: &str| {
        let value = if typed.is_empty() { fallback } else { typed };
        if a.shop.jalali {
            format!(
                "type=\"text\" inputmode=\"numeric\" dir=\"ltr\" value=\"{}\"",
                esc(value)
            )
        } else {
            format!("type=\"date\" value=\"{}\"", esc(value))
        }
    };
    let today = if a.shop.jalali {
        date(l, true, &a.today)
    } else {
        a.today.clone()
    };
    let (alert, confirm) = match error {
        Some("warn_duplicate") => (
            format!("<div class=\"note bad\">{}</div>", l.t("warn_duplicate")),
            format!(
                "<label class=\"check\"><input type=\"checkbox\" name=\"confirmed\" value=\"1\" required>{}</label>",
                l.t("f_confirm")
            ),
        ),
        Some(e) => (
            format!("<div class=\"note bad\" role=\"alert\">{}</div>", l.t(e)),
            String::new(),
        ),
        None => (String::new(), String::new()),
    };
    let open = if error.is_some() || a.pay.is_some() {
        " open"
    } else {
        ""
    };
    format!(
        "<details class=\"card\" id=\"pay\"{open}><summary class=\"btn wide\">{title}</summary>\
         <p class=\"dim\">{help}</p>{alert}\
         <form method=\"post\" action=\"{base}/pay?l={lang}\" enctype=\"multipart/form-data\">\
         <input type=\"hidden\" name=\"nonce\" value=\"{nonce}\">\
         <label>{for_}<select name=\"target\">{options}</select></label>\
         <label>{l_amount}<input name=\"amount\" inputmode=\"decimal\" required value=\"{typed}\"></label>\
         <label>{l_method}<select name=\"method\">{methods}</select></label>\
         <label>{l_date}<input name=\"date\" {date_attr}></label>\
         <label>{l_ref}<input name=\"reference\" maxlength=\"120\" dir=\"ltr\" value=\"{reference}\"></label>\
         <label>{l_due}<input name=\"due\" {due_attr}></label>\
         <label>{l_note}<input name=\"note\" maxlength=\"300\" value=\"{note}\"></label>\
         <label>{l_photo}<input type=\"file\" name=\"photo\" accept=\"image/jpeg,image/png,image/webp\"></label>\
         {confirm}<p><button class=\"wide\">{send}</button></p></form></details>",
        title = l.t("i_paid"),
        help = l.t("f_help"),
        base = a.base,
        lang = l.0,
        nonce = uuid::Uuid::new_v4().simple(),
        for_ = l.t("f_for"),
        l_amount = l.t("f_amount"),
        typed = esc(&typed),
        l_method = l.t("f_method"),
        l_date = l.t("f_date"),
        date_attr = day(&form.date, &today),
        l_ref = l.t("f_reference"),
        reference = esc(&form.reference),
        l_due = l.t("f_due"),
        due_attr = day(&form.due, ""),
        l_note = l.t("f_note"),
        note = esc(&form.note),
        l_photo = l.t("f_photo"),
        send = l.t("f_send"),
    )
}

fn claims_html(l: Lang, a: &Account<'_>) -> String {
    let mut out = String::new();
    for c in a.claims {
        let unit = a.money.by_id(st::uuid_of(c, "unit"));
        let status = st::str_of(c, "status").unwrap_or("pending");
        let class = match status {
            "approved" => "good",
            "rejected" => "bad",
            _ => "dim",
        };
        let reason = st::str_of(c, "reason").filter(|r| !r.is_empty());
        out.push_str(&format!(
            "<div class=\"card\"><div class=\"row\"><b>{}</b><span class=\"{class}\">{}</span></div>\
             <div class=\"dim\">{} · {}</div>{}</div>",
            amount(l, st::minor_of(c, "amount_minor"), &unit),
            l.t(&format!("s_{status}")),
            date(l, a.shop.jalali, st::str_of(c, "date").unwrap_or("")),
            l.t(&format!("m_{}", st::str_of(c, "method").unwrap_or("cash"))),
            reason.map_or_else(String::new, |r| format!("<div>{}</div>", l.with("reason", "r", &esc(r)))),
        ));
    }
    out
}

fn invoices_html(l: Lang, a: &Account<'_>) -> String {
    a.invoices
        .iter()
        .map(|inv| {
            let state = if inv.remaining() == 0 {
                format!("<span class=\"good\">{}</span>", l.t("fully_paid"))
            } else {
                format!("<span>{}: {}</span>", l.t("remaining"), amount(l, inv.remaining(), &inv.unit))
            };
            format!(
                "<a class=\"card row\" href=\"{}/i/{}?l={}\"><span><b>{}</b> {}<br><span class=\"dim\">{}</span></span>\
                 <span>{}<br>{state}</span></a>",
                a.base,
                inv.id,
                l.0,
                l.t(&kind_key(&inv.kind)),
                l.digits(&esc(&inv.number)),
                date(l, a.shop.jalali, &inv.date),
                amount(l, inv.total, &inv.unit),
            )
        })
        .collect()
}

fn payments_html(l: Lang, a: &Account<'_>) -> String {
    a.payments
        .iter()
        .map(|p| {
            let cheque = p.cheque.as_ref().map_or_else(String::new, |s| {
                format!(" · {}", l.t(&format!("ch_{s}")))
            });
            format!(
                "<div class=\"card row\"><span><b>{}</b><br><span class=\"dim\">{} · {}{cheque}</span></span><span>{}</span></div>",
                l.t(if p.from_customer { "you_paid" } else { "shop_paid" }),
                date(l, a.shop.jalali, &p.date),
                l.t(&format!("m_{}", p.method)),
                amount(l, p.amount, &p.unit),
            )
        })
        .collect()
}

fn minor(v: &Value) -> i128 {
    v["minor"]
        .as_str()
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

fn statement_html(l: Lang, a: &Account<'_>) -> String {
    let mut out = String::new();
    for s in a.statements {
        let lines = s.data["lines"]
            .as_array()
            .map(Vec::as_slice)
            .unwrap_or_default();
        if lines.is_empty() {
            continue;
        }
        let n = |v: &Value| l.number(minor(v), s.unit.scale);
        let rows: String = lines
            .iter()
            .map(|line| {
                let change = minor(&line["debit"]) - minor(&line["credit"]);
                let sign = if change >= 0 { "+" } else { "" };
                format!(
                    "<tr><td>{}<br><span class=\"dim\">{} {}</span></td><td><bdi dir=\"ltr\">{sign}{}</bdi></td><td><bdi>{}</bdi></td></tr>",
                    date(l, a.shop.jalali, line["date"].as_str().unwrap_or("")),
                    l.t(&format!("d_{}", line["doc_type"].as_str().unwrap_or("journal"))),
                    l.digits(&esc(line["doc_no"].as_str().unwrap_or(""))),
                    l.number(change, s.unit.scale),
                    n(&line["balance"]),
                )
            })
            .collect();
        let unit = esc(&l.unit(&s.unit.code));
        out.push_str(&format!(
            "<details class=\"card\"><summary>{} {}</summary><table><thead><tr><th>{}</th><th>{}</th><th>{}</th></tr></thead><tbody>{rows}</tbody></table>\
             <p class=\"dim\">{}: {} · {}: {}</p></details>",
            l.t("statement"),
            l.with("st_in", "unit", &unit),
            l.t("st_date"),
            l.t("f_amount"),
            l.t("st_balance"),
            l.t("st_purchases"),
            n(&s.data["total_debit"]),
            l.t("st_payments"),
            n(&s.data["total_credit"]),
        ));
    }
    out
}

pub(crate) fn account(l: Lang, a: &Account<'_>) -> String {
    let mut b = header(a.shop);
    b.push_str(&format!(
        "<p>{}</p>",
        l.with("account_of", "name", &esc(a.name))
    ));
    if a.preview {
        b.push_str(&format!("<div class=\"note\">{}</div>", l.t("preview")));
    }
    if a.sent {
        b.push_str(&format!(
            "<div class=\"note good\" role=\"status\">{}</div>",
            l.t("sent")
        ));
    }
    b.push_str(&balances_html(l, a));
    if !a.preview {
        b.push_str(&form_html(l, a));
    }
    let section = |b: &mut String, key: &str, inner: String| {
        if !inner.is_empty() {
            b.push_str(&format!("<h2>{}</h2>{inner}", l.t(key)));
        }
    };
    section(&mut b, "open_invoices", open_html(l, a));
    section(&mut b, "claims", claims_html(l, a));
    let invoices = invoices_html(l, a);
    let payments = payments_html(l, a);
    let statements = statement_html(l, a);
    if invoices.is_empty() && payments.is_empty() && statements.is_empty() {
        b.push_str(&format!("<p class=\"dim\">{}</p>", l.t("nothing")));
    }
    section(&mut b, "all_invoices", invoices);
    section(&mut b, "payments", payments);
    b.push_str(&statements);
    document(l, &l.t("title"), a.base, &b)
}

pub(crate) fn invoice(
    l: Lang,
    shop: &Shop,
    name: &str,
    base: &str,
    inv: &Invoice,
    lines: &[Line],
) -> String {
    let n = |v: i128| l.number(v, inv.unit.scale);
    let rows: String = lines
        .iter()
        .map(|line| {
            format!(
                "<tr><td>{}<br><span class=\"dim\"><bdi>{} × {}</bdi></span></td><td><bdi>{}</bdi></td></tr>",
                esc(&line.name),
                l.digits(&esc(&line.qty)),
                n(line.price),
                n(line.total),
            )
        })
        .collect();
    let field = |k: &str| {
        let k = if inv.own_currency() {
            format!("doc_{k}")
        } else {
            k.to_string()
        };
        st::minor_of(&inv.row, &k)
    };
    let mut totals = String::new();
    let mut row = |key: &str, v: i128| {
        totals.push_str(&format!(
            "<div class=\"row\"><span>{}</span><b>{}</b></div>",
            l.t(key),
            amount(l, v, &inv.unit)
        ));
    };
    let (subtotal, discount, tax) = (
        field("subtotal_minor"),
        field("discount_minor"),
        field("tax_minor"),
    );
    if discount != 0 || tax != 0 {
        row("subtotal", subtotal);
    }
    if discount != 0 {
        row("discount", discount);
    }
    if tax != 0 {
        row("tax", tax);
    }
    row("total", inv.total);
    row("paid", inv.paid);
    row("remaining", inv.remaining());
    let body = format!(
        "{}<h2>{} · {}</h2><p class=\"dim\">{} · {}</p>\
         <table><thead><tr><th>{}</th><th>{}</th></tr></thead><tbody>{rows}</tbody></table>\
         <div class=\"card\">{totals}</div>\
         <p class=\"row\"><a class=\"act\" href=\"{base}?l={}\">{}</a><button data-print hidden>{}</button></p>",
        header(shop),
        l.t(&kind_key(&inv.kind)),
        l.with("number", "n", &l.digits(&esc(&inv.number))),
        date(l, shop.jalali, &inv.date),
        esc(name),
        l.t("item"),
        l.t("total"),
        l.0,
        l.t("back"),
        l.t("print"),
    );
    let title = l.with("invoice", "n", &inv.number);
    document(l, &title, &format!("{base}/i/{}", inv.id), &body)
}

/// A sign-up's own page while it waits, or after it was refused.
pub(crate) fn waiting(l: Lang, shop: &Shop, base: &str, reg: &Record) -> String {
    let rejected = st::str_of(reg, "status") == Some("rejected");
    let name = esc(st::str_of(reg, "name").unwrap_or(""));
    let inner = if rejected {
        let reason = st::str_of(reg, "reason").filter(|r| !r.is_empty());
        format!(
            "<div class=\"note bad\"><b>{}</b>{}</div>",
            l.t("w_rejected"),
            reason.map_or_else(String::new, |r| format!(
                "<div>{}</div>",
                l.with("reason", "r", &esc(r))
            ))
        )
    } else {
        format!(
            "<div class=\"note\"><b>{}</b><div>{}</div></div><button class=\"wide\" data-copy hidden>{}</button>",
            l.t("w_title"),
            l.t("w_help"),
            l.t("w_copy")
        )
    };
    let body = format!("{}<p>{name}</p>{inner}", header(shop));
    document(l, &l.t("title"), base, &body)
}

pub(crate) fn sign_up(
    l: Lang,
    shop: &Shop,
    base: &str,
    form: &SignUpForm,
    login: bool,
    error: Option<&str>,
) -> String {
    let alert = error.map_or_else(String::new, |e| {
        format!("<div class=\"note bad\" role=\"alert\">{}</div>", l.t(e))
    });
    let title = l.with("j_title", "name", &shop.name);
    // a known customer comes in with a code instead of a link
    let enter = if login {
        format!(
            "<h2>{}</h2><p class=\"dim\">{}</p>\
             <form method=\"post\" action=\"{base}?l={}\" enctype=\"multipart/form-data\">\
             <input type=\"hidden\" name=\"login\" value=\"1\">\
             <label>{}<input name=\"mobile\" type=\"tel\" required maxlength=\"20\" autocomplete=\"tel\" dir=\"ltr\"></label>\
             <p><button class=\"wide\">{}</button></p></form>",
            l.t("l_title"),
            l.t("l_help"),
            l.0,
            l.t("j_mobile"),
            l.t("l_send"),
        )
    } else {
        String::new()
    };
    let body = format!(
        "{}{alert}{enter}<h2>{}</h2><p class=\"dim\">{}</p>\
         <form method=\"post\" action=\"{base}?l={}\" enctype=\"multipart/form-data\">\
         <label>{}<input name=\"name\" required maxlength=\"200\" autocomplete=\"name\" value=\"{}\"></label>\
         <label>{}<input name=\"mobile\" type=\"tel\" required maxlength=\"20\" autocomplete=\"tel\" dir=\"ltr\" value=\"{}\"></label>\
         <label>{}<input name=\"email\" type=\"email\" maxlength=\"120\" autocomplete=\"email\" dir=\"ltr\" value=\"{}\"></label>\
         <label>{}<input name=\"address\" maxlength=\"300\" autocomplete=\"street-address\" value=\"{}\"></label>\
         <p><button class=\"wide\">{}</button></p></form>",
        header(shop),
        esc(&title),
        l.t("j_help"),
        l.0,
        l.t("j_name"),
        esc(&form.name),
        l.t("j_mobile"),
        esc(&form.mobile),
        l.t("j_email"),
        esc(&form.email),
        l.t("j_address"),
        esc(&form.address),
        l.t("j_send"),
    );
    document(l, &title, base, &body)
}

/// The second step of a sign-up: the code sent to the number. The typed details travel along.
pub(crate) fn sign_code(
    l: Lang,
    shop: &Shop,
    base: &str,
    form: &SignUpForm,
    number: &str,
    note: Option<&str>,
) -> String {
    let alert = note.map_or_else(String::new, |e| {
        format!("<div class=\"note bad\" role=\"alert\">{}</div>", l.t(e))
    });
    let title = l.with("j_title", "name", &shop.name);
    let kept: String = [
        ("name", &form.name),
        ("mobile", &form.mobile),
        ("email", &form.email),
        ("address", &form.address),
        ("login", &String::from(if form.login { "1" } else { "" })),
    ]
    .iter()
    .map(|(k, v)| format!("<input type=\"hidden\" name=\"{k}\" value=\"{}\">", esc(v)))
    .collect();
    let help = l.with(
        "c_help",
        "mobile",
        &format!("<bdi dir=\"ltr\">{}</bdi>", l.digits(number)),
    );
    let body = format!(
        "{}<h2>{}</h2><p class=\"dim\">{help}</p>{alert}\
         <form method=\"post\" action=\"{base}?l={}\" enctype=\"multipart/form-data\">{kept}\
         <label>{}<input name=\"code\" inputmode=\"numeric\" autocomplete=\"one-time-code\" maxlength=\"6\" dir=\"ltr\" autofocus></label>\
         <p><button class=\"wide\">{}</button></p>\
         <p><button class=\"wide\" name=\"resend\" value=\"1\">{}</button></p></form>\
         <p><a href=\"{base}?l={}\">{}</a></p>",
        header(shop),
        esc(&title),
        l.0,
        l.t("c_code"),
        l.t(if form.login { "l_check" } else { "c_check" }),
        l.t("c_resend"),
        l.0,
        l.t("c_change"),
    );
    document(l, &title, base, &body)
}

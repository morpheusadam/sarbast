//! What a shop's panel can list, so the owner picks instead of typing: sender lines, approved
//! patterns and phonebooks. Only what each panel's documented API offers; reading it sends nothing.

use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::sms_config;
use crate::smsgw_live::{Account, Failure, ask};
use crate::util::field_err;

const IPPANEL: &str = "https://edge.ippanel.com";
/// Pages of a hundred read from one list.
const PAGES: u64 = 10;

/// Which lists a panel offers: (senders, patterns, phonebooks).
pub fn offers(provider: &str) -> (bool, bool, bool) {
    match provider {
        "ippanel" => (true, true, true),
        // Kavenegar tells only its default line; SMS.ir and Melipayamak their lines
        "kavenegar" | "smsir" | "melipayamak" => (true, false, false),
        _ => (false, false, false),
    }
}

fn word(v: &Value) -> Option<String> {
    match v {
        Value::String(s) if !s.trim().is_empty() => Some(s.trim().to_string()),
        Value::Number(n) => Some(n.to_string()),
        _ => None,
    }
}

/// Every phone line in an answer whose shape the panel does not promise: items of a list and
/// values under a key naming a number.
fn lines(v: &Value, named: bool, out: &mut Vec<String>) {
    match v {
        Value::Object(map) => {
            for (key, v) in map {
                lines(v, key.to_ascii_lowercase().contains("number"), out);
            }
        }
        Value::Array(items) => {
            for v in items {
                lines(v, true, out);
            }
        }
        _ => {
            if named
                && let Some(s) = word(v)
                && (4..=20).contains(&s.len())
                && s.trim_start_matches('+')
                    .bytes()
                    .all(|b| b.is_ascii_digit())
                && !out.contains(&s)
            {
                out.push(s);
            }
        }
    }
}

/// All pages of one IPPanel list.
async fn ippanel(a: &Account, path: &str) -> std::result::Result<Vec<Value>, Failure> {
    let headers = [("Authorization", a.key.clone())];
    let mut rows = Vec::new();
    for page in 1..=PAGES {
        let path = format!("{path}?page={page}&per_page=100");
        let answer = ask(a, IPPANEL, &path, &headers, None).await?;
        if answer["meta"]["status"].as_bool() == Some(false) {
            let why = answer["meta"]["message"].as_str().unwrap_or_default();
            return Err(Failure::Rejected(crate::smsgw_live::masked(a, why)));
        }
        rows.extend(answer["data"].as_array().cloned().unwrap_or_default());
        if answer["meta"]["last_page"].as_u64().unwrap_or(1) <= page {
            break;
        }
    }
    Ok(rows)
}

async fn senders(a: &Account) -> std::result::Result<Vec<String>, Failure> {
    let mut out = Vec::new();
    match a.provider.as_str() {
        "kavenegar" => {
            let path = format!(
                "/v1/{}/account/config.json",
                sarbast_posting::providers::form_encode(&a.key)
            );
            let answer = ask(a, "https://api.kavenegar.com", &path, &[], None).await?;
            let e = &answer["entries"];
            let e = if e.is_array() { &e[0] } else { e };
            out.extend(word(&e["defaultsender"]));
        }
        "smsir" => {
            let headers = [("X-API-KEY", a.key.clone())];
            let answer = ask(a, "https://api.sms.ir", "/v1/line", &headers, None).await?;
            lines(&answer["data"], false, &mut out);
        }
        "melipayamak" => {
            let body = format!(
                "username={}&password={}",
                sarbast_posting::providers::form_encode(&a.username),
                sarbast_posting::providers::form_encode(&a.key)
            );
            let headers = [(
                "Content-Type",
                "application/x-www-form-urlencoded".to_string(),
            )];
            let host = "https://rest.payamak-panel.com";
            let path = "/api/SendSMS/GetUserNumbers";
            let answer = ask(a, host, path, &headers, Some(body)).await?;
            lines(&answer, false, &mut out);
        }
        _ => {
            for row in ippanel(a, "/v1/api/number/numbers").await? {
                out.extend(word(&row["number"]));
            }
        }
    }
    Ok(out)
}

fn pattern(row: &Value) -> Option<Value> {
    let code = word(&row["pattern_code"])?;
    let vars: Vec<String> = row["variable"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|v| word(&v["name"]))
        .collect();
    Some(json!({
        "code": code,
        "title": word(&row["title"]).or_else(|| word(&row["pattern_description"])).unwrap_or_default(),
        "text": word(&row["pattern_message"]).unwrap_or_default(),
        "vars": vars,
    }))
}

/// `sb_party.sms.catalog` -> `{offers, senders, patterns, phonebooks, error, answer}`, read with
/// the saved key. A list the panel fails to give stays empty and `error` says why.
pub async fn get(ctx: &Ctx, _input: Value) -> Result<Value> {
    let c = sms_config::load(ctx)?;
    let a = c.account();
    if a.key.is_empty() || (a.provider == "melipayamak" && a.username.is_empty()) {
        return Err(field_err(
            "key",
            "sms.not_configured",
            "save the panel's key first",
        ));
    }
    let (has_senders, has_patterns, has_books) = offers(&a.provider);
    let (mut error, mut answer) = ("", String::new());
    let mut keep = |r: std::result::Result<Vec<Value>, Failure>| {
        r.unwrap_or_else(|f| {
            (error, answer) = match f {
                Failure::Offline => ("offline", String::new()),
                Failure::Unreachable => ("no_answer", String::new()),
                Failure::Rejected(text) => ("rejected", text),
            };
            Vec::new()
        })
    };
    let lines = if has_senders {
        keep(
            senders(&a)
                .await
                .map(|l| l.into_iter().map(Value::String).collect()),
        )
    } else {
        Vec::new()
    };
    let patterns = if has_patterns {
        // only approved ones can be sent
        keep(ippanel(&a, "/v1/api/patterns").await.map(|rows| {
            rows.iter()
                .filter(|r| r["pattern_status"].as_str().is_none_or(|s| s == "active"))
                .filter_map(pattern)
                .collect()
        }))
    } else {
        Vec::new()
    };
    let books = if has_books {
        keep(
            ippanel(&a, "/v1/api/phonebooks/list-new")
                .await
                .map(|rows| {
                    rows.iter()
                        .filter_map(|r| {
                            Some(json!({ "id": word(&r["id"])?,
                                 "name": word(&r["title"]).unwrap_or_default() }))
                        })
                        .collect()
                }),
        )
    } else {
        Vec::new()
    };
    Ok(json!({
        "offers": { "senders": has_senders, "patterns": has_patterns, "phonebooks": has_books },
        "senders": lines,
        "patterns": patterns,
        "phonebooks": books,
        "error": error,
        "answer": answer,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lines_are_found_in_either_shape() {
        let mut out = Vec::new();
        lines(&json!([30001, "+9830002", "30001"]), false, &mut out);
        assert_eq!(out, ["30001", "+9830002"]);
        let mut out = Vec::new();
        let answer = json!({ "RetStatus": 1, "StrRetStatus": "Ok",
                             "Data": [{ "Number": "5000400", "Id": 7 }] });
        lines(&answer, false, &mut out);
        assert_eq!(out, ["5000400"]);
    }

    #[test]
    fn a_pattern_row() {
        let row = json!({ "pattern_code": "abc", "title": null, "pattern_description": "Hello",
                          "pattern_message": "Hi %who%", "variable": [{ "name": "who" }] });
        assert_eq!(
            pattern(&row),
            Some(json!({ "code": "abc", "title": "Hello", "text": "Hi %who%", "vars": ["who"] }))
        );
        assert_eq!(pattern(&json!({})), None);
    }
}

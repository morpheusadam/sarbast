//! Person-name search (autocomplete): `sb_party.party.search`, `sb_party.party.count` and the
//! rebuild of the last-used projection. Search runs on the folded `name_norm` / `search_norm`
//! columns (the same folding as the UI `foldText`), so Persian and Arabic letter forms, digits
//! and the zero-width joiner all match. Results come most recently used first.

use sarbast_posting::{sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::party::{OTHER_KIND, STAFF_KIND, balances, roles_of};
use crate::util::{base_unit_code, field_err, money};

/// Columns the engine fills itself on a party record.
pub const NORM_ENGINE: &[&str] = &["name_norm", "search_norm"];

/// Default and largest page of a search.
const DEFAULT_LIMIT: i64 = 20;
const MAX_LIMIT: i64 = 50;

/// The search fold: Arabic letter forms to Persian, Persian and Arabic digits to ASCII, marks,
/// tatweel and the zero-width joiner dropped, lower case, single spaces. Mirrors `foldText`.
pub fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '\u{064a}' | '\u{0649}' => out.push('\u{06cc}'),
            '\u{0643}' => out.push('\u{06a9}'),
            '\u{06f0}'..='\u{06f9}' => out.push(char::from(b'0' + (c as u32 - 0x06f0) as u8)),
            '\u{0660}'..='\u{0669}' => out.push(char::from(b'0' + (c as u32 - 0x0660) as u8)),
            '\u{064b}'..='\u{065f}' | '\u{0670}' | '\u{0640}' | '\u{200c}' => {}
            _ => out.extend(c.to_lowercase()),
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `(name_norm, search_norm)` of a party: the folded name, and the folded name plus the digits of
/// every phone.
pub fn norms(name: &str, phones: &[&str]) -> (String, String) {
    let n = fold(name);
    let mut s = n.clone();
    for p in phones {
        let digits: String = fold(p).chars().filter(char::is_ascii_digit).collect();
        if !digits.is_empty() {
            s.push(' ');
            s.push_str(&digits);
        }
    }
    (n, s)
}

/// The two norm fields to store for these name and phones.
pub fn norm_fields(name: &str, phones: &[&str]) -> [(&'static str, Value); 2] {
    let (a, b) = norms(name, phones);
    [("name_norm", json!(a)), ("search_norm", json!(b))]
}

fn like_escape(w: &str) -> String {
    let mut o = String::with_capacity(w.len() + 2);
    for c in w.chars() {
        if matches!(c, '\\' | '%' | '_') {
            o.push('\\');
        }
        o.push(c);
    }
    o
}

/// The kind condition of `core.party.list`, as SQL over alias `p`.
fn kind_sql(input: &Value) -> Result<String> {
    let staff = input.get("staff").and_then(Value::as_bool).unwrap_or(false);
    Ok(match input.get("kind").and_then(Value::as_str) {
        None | Some("all") | Some("") => {
            if staff {
                "true".to_string()
            } else {
                format!("p.kind not in ('{STAFF_KIND}', '{OTHER_KIND}')")
            }
        }
        Some(k @ ("customer" | "supplier")) => format!("p.kind in ('{k}', 'both')"),
        Some(k @ ("both" | "employee" | "other")) => format!("p.kind = '{k}'"),
        Some(_) => return Err(field_err("kind", "validation", "unknown party kind")),
    })
}

/// Give every party saved before the norm columns existed its folded copies (idempotent; only
/// rows without them are touched, so a company that is already filled pays one cheap query).
pub async fn ensure_norms(ctx: &Ctx) -> Result<()> {
    let t = sql::table(ctx, "party", "party")?;
    let mut tx = sql::read_tx(ctx).await?;
    let missing: i64 = sqlx::query_scalar(sqlx::AssertSqlSafe(format!(
        "select count(*) from {t} where name_norm is null and archived_at is null"
    )))
    .fetch_one(tx.conn())
    .await?;
    tx.commit().await?;
    if missing == 0 {
        return Ok(());
    }
    for r in st::list_all(ctx, "party", "party", None, &["code"]).await? {
        if r.get("name_norm").is_some_and(|v| !v.is_null()) {
            continue;
        }
        let s = |k: &str| st::str_of(&r, k).unwrap_or("").to_string();
        let (name, phones) = (
            s("name"),
            [s("phone"), s("phone2"), s("phone3"), s("phone4")],
        );
        let refs: Vec<&str> = phones.iter().map(String::as_str).collect();
        let mut patch = Record::new();
        for (k, v) in norm_fields(&name, &refs) {
            patch.insert(k.into(), v);
        }
        st::update(
            ctx,
            "party",
            "party",
            st::id_of(&r)?,
            st::version_of(&r),
            &patch,
            NORM_ENGINE,
        )
        .await?;
    }
    Ok(())
}

type Row = (
    Uuid,
    String,
    String,
    String,
    String,
    String,
    bool,
    Option<String>,
);

/// `sb_party.party.search` `{q?, limit?, kind?, staff?, role?, all?, ids?}`
/// -> `{items: [{id, code, name, kind, phone, roles, active, balance, last_used_at}], total_matches}`.
/// An empty `q` returns the most recently used parties; `ids` returns exactly those parties.
pub async fn search(ctx: &Ctx, input: Value) -> Result<Value> {
    ensure_norms(ctx).await?;
    let limit = input
        .get("limit")
        .and_then(Value::as_i64)
        .unwrap_or(DEFAULT_LIMIT)
        .clamp(1, MAX_LIMIT);
    let all = input.get("all").and_then(Value::as_bool).unwrap_or(false);
    let role = input
        .get("role")
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty())
        .map(str::to_string);
    let ids: Vec<Uuid> = input
        .get("ids")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|v| v.as_str().and_then(|s| s.parse().ok()))
                .take(MAX_LIMIT as usize)
                .collect()
        })
        .unwrap_or_default();
    let by_ids = input.get("ids").is_some();
    let q = fold(input.get("q").and_then(Value::as_str).unwrap_or(""));
    let words: Vec<String> = q
        .split(' ')
        .filter(|w| !w.is_empty())
        .map(like_escape)
        .collect();

    let pt = sql::table(ctx, "party", "party")?;
    let ut = sql::table(ctx, "party", "party_use")?;
    // $1 = ids, $2 = role, $3.. = one `%word%` per word, then the prefix and exact keys
    let mut cond = vec!["p.archived_at is null".to_string(), kind_sql(&input)?];
    if !all && !by_ids {
        cond.push("coalesce(p.active, true)".into());
    }
    if by_ids {
        cond.push("p.id = any($1)".into());
    } else {
        cond.push("($1::uuid[] is null or true)".into());
    }
    if role.is_some() {
        cond.push("(',' || coalesce(p.roles, '') || ',') like '%,' || $2 || ',%'".into());
    } else {
        cond.push("($2::text is null or true)".into());
    }
    let mut n = 2;
    for _ in &words {
        n += 1;
        cond.push(format!(
            "(p.search_norm like ${n} escape '\\' or lower(p.code) like ${n} escape '\\')"
        ));
    }
    let (pre, ex) = (n + 1, n + 2);
    let where_sql = cond.join(" and ");
    let order = format!(
        "coalesce(lower(p.code) = ${ex} or p.phone = ${ex}, false) desc, \
         coalesce(p.name_norm like ${pre} escape '\\', false) desc, \
         u.last_used_at desc nulls last, p.name_norm asc, p.code asc"
    );
    let sel = format!(
        "select p.id, p.code, p.name, p.kind, coalesce(p.phone, ''), coalesce(p.roles, ''), \
         coalesce(p.active, true), to_char(u.last_used_at at time zone 'UTC', \
         'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"') \
         from {pt} p left join {ut} u on u.party = p.id and u.archived_at is null \
         where {where_sql} order by {order} limit {limit}"
    );
    let cnt = format!("select count(*) from {pt} p where {where_sql}");
    let first = words.first().cloned().unwrap_or_default();
    let first_pre = format!("{first}%");

    macro_rules! binds {
        ($qb:expr) => {{
            let mut qb = $qb.bind(&ids).bind(role.clone().unwrap_or_default());
            for w in &words {
                qb = qb.bind(format!("%{w}%"));
            }
            qb.bind(first_pre.clone()).bind(q.clone())
        }};
    }

    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<Row> = binds!(sqlx::query_as(sqlx::AssertSqlSafe(sel)))
        .fetch_all(tx.conn())
        .await?;
    let total: i64 = {
        // the count has no order keys: bind only what its text names
        let mut qb = sqlx::query_scalar(sqlx::AssertSqlSafe(cnt))
            .bind(&ids)
            .bind(role.clone().unwrap_or_default());
        for w in &words {
            qb = qb.bind(format!("%{w}%"));
        }
        qb.fetch_one(tx.conn()).await?
    };
    tx.commit().await?;

    let unit = base_unit_code(ctx).await?;
    let want: Vec<Uuid> = rows.iter().map(|r| r.0).collect();
    let bal = balances_of(ctx, &want).await?;
    let items: Vec<Value> = rows
        .into_iter()
        .map(|(id, code, name, kind, phone, roles, active, used)| {
            let roles: Vec<&str> = roles.split(',').filter(|t| !t.is_empty()).collect();
            json!({
                "id": id.to_string(), "code": code, "name": name, "kind": kind,
                "phone": phone, "roles": roles, "active": active,
                "balance": money(&unit, bal.get(&id).copied().unwrap_or(0)),
                "last_used_at": used,
            })
        })
        .collect();
    Ok(json!({ "items": items, "total_matches": total }))
}

/// Receivable minus payable of just these parties (the same sums as the full `balances`).
async fn balances_of(ctx: &Ctx, ids: &[Uuid]) -> Result<std::collections::HashMap<Uuid, i128>> {
    if ids.is_empty() {
        return Ok(Default::default());
    }
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let acc = sql::table(ctx, "ledger", "account")?;
    let q = format!(
        "select l.party, coalesce(sum(l.base_debit_minor - l.base_credit_minor), 0)::text \
         from {jl} l join {je} e on e.id = l.entry join {acc} a on a.id = l.account \
         where l.party = any($1) and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and a.system_key in ('ar', 'ap') group by l.party",
        states = sql::COUNTED_STATES
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, String)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .bind(ids)
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    Ok(rows
        .into_iter()
        .map(|(id, n)| (id, n.parse::<i128>().unwrap_or(0)))
        .collect())
}

/// `sb_party.party.count` `{kind?, staff?, all?, role?}` -> `{total}`: how many parties a picker
/// can offer. The UI picks its minimum query length from it.
pub async fn count(ctx: &Ctx, input: Value) -> Result<Value> {
    let all = input.get("all").and_then(Value::as_bool).unwrap_or(false);
    let role = input
        .get("role")
        .and_then(Value::as_str)
        .filter(|t| !t.is_empty())
        .map(str::to_string);
    let pt = sql::table(ctx, "party", "party")?;
    let mut cond = vec!["p.archived_at is null".to_string(), kind_sql(&input)?];
    if !all {
        cond.push("coalesce(p.active, true)".into());
    }
    if role.is_some() {
        cond.push("(',' || coalesce(p.roles, '') || ',') like '%,' || $1 || ',%'".into());
    }
    let q = format!("select count(*) from {pt} p where {}", cond.join(" and "));
    let mut tx = sql::read_tx(ctx).await?;
    let mut qb = sqlx::query_scalar(sqlx::AssertSqlSafe(q));
    if let Some(r) = &role {
        qb = qb.bind(r.clone());
    }
    let total: i64 = qb.fetch_one(tx.conn()).await?;
    tx.commit().await?;
    Ok(json!({ "total": total }))
}

/// `sb_party.party.use_rebuild`: recompute the whole last-used projection from the journal. The
/// journal is only read. Returns the number of parties that have been used.
pub async fn use_rebuild(ctx: &Ctx, _input: Value) -> Result<Value> {
    let jl = sql::table(ctx, "ledger", "journal_line")?;
    let je = sql::table(ctx, "ledger", "journal_entry")?;
    let q = format!(
        "select l.party, to_char(max(e.posted_at) at time zone 'UTC', \
         'YYYY-MM-DD\"T\"HH24:MI:SS\"Z\"'), count(distinct l.entry) \
         from {jl} l join {je} e on e.id = l.entry \
         where l.party is not null and l.archived_at is null and e.archived_at is null \
           and e.state in {states} and e.posted_at is not null group by l.party",
        states = sql::COUNTED_STATES
    );
    let mut tx = sql::read_tx(ctx).await?;
    let rows: Vec<(Uuid, String, i64)> = sqlx::query_as(sqlx::AssertSqlSafe(q))
        .fetch_all(tx.conn())
        .await?;
    tx.commit().await?;
    let mut n = 0;
    for (party, at, count) in &rows {
        sarbast_posting::party_use::set(ctx, *party, at, *count).await?;
        n += 1;
    }
    Ok(json!({ "parties": n }))
}

/// Roles of a record, re-exported for the picker rows.
pub fn roles(r: &Record) -> Vec<String> {
    roles_of(r)
}

#[allow(dead_code)]
fn _keep(_: &dyn Fn(&Ctx) -> Result<std::collections::HashMap<Uuid, i128>>) {
    let _ = balances;
}

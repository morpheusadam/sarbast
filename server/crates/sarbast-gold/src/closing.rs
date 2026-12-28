//! Closing (data cleanup): seal the old documents up to a cutoff date and carry the open balances
//! forward as real opening entries.
//!
//! Nothing is deleted. A closing posts two append-only double-entry sets: one dated the cutoff that
//! zeroes each carried (account, unit, party) balance against the opening clearing account, and
//! one dated the carry date that sets the same balances again. Net per account is zero, so every
//! metal and money balance stays exactly what it was; only the history before the carry date is
//! sealed (`archived` flag on the vouchers, tag documents and their journal entries) and hidden.
//! Amounts are integer minor units per ledger unit, never floats.

use std::collections::{BTreeMap, HashSet};

use sarbast_posting::posting::check_date;
use sarbast_posting::{AccountRef, EntryDraft, LineDraft, numbering, post, set_archived, sql, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use uuid::Uuid;

use crate::common::{
    APP, XAG, XAU, XPT, base_code, ensure_books, field_err, in_str, parse_minor, purity, rec_mg,
    today,
};
use crate::stock::on_hand;

const SERIES: &str = "gold_closing";
const SOURCE_KIND: &str = "gold.closing";
/// Group pairs per posted entry, to keep every entry small.
const CHUNK: usize = 100;
/// The accounts a closing can carry.
const KEYS: [&str; 11] = [
    "gold_party",
    "ar",
    "ap",
    "cash",
    "bank",
    "cheques_on_hand",
    "cheques_payable",
    "gold_stock",
    "coin_stock",
    "coin_party",
    "stone_stock",
];

#[derive(Default)]
struct Carry {
    party_balances: bool,
    bank_balances: bool,
    tags: bool,
    cheques: bool,
    made_goods: bool,
    melted_misc: bool,
    coin_stock: bool,
    coin_account: bool,
    stones: bool,
    silver: bool,
    platinum: bool,
}

struct Options {
    scope_all: bool,
    cutoff: String,
    carry_head: bool,
    carry: Carry,
    coin_codes: Vec<String>,
    archive_documents: bool,
    archive_parties_no_carry: bool,
}

fn flag(v: &Value, k: &str) -> bool {
    v.get(k).and_then(Value::as_bool).unwrap_or(false)
}

fn read_options(input: &Value) -> Result<Options> {
    let scope = in_str(input, "scope").unwrap_or("all");
    if scope != "all" && scope != "tags_only" {
        return Err(field_err(
            "options",
            "gold.closing.bad_scope",
            "scope is all or tags_only",
        ));
    }
    let cutoff = match in_str(input, "cutoff") {
        Some(c) => check_date(c)
            .map_err(|_| field_err("options", "gold.closing.bad_cutoff", "bad cutoff date"))?,
        None => String::new(),
    };
    let none = Value::Null;
    let c = input.get("carry").unwrap_or(&none);
    let coin_codes = input
        .get("coin_codes")
        .and_then(Value::as_array)
        .map(|a| {
            a.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    Ok(Options {
        scope_all: scope == "all",
        cutoff,
        carry_head: in_str(input, "carry_date") == Some("head"),
        carry: Carry {
            party_balances: flag(c, "party_balances"),
            bank_balances: flag(c, "bank_balances"),
            tags: flag(c, "tags"),
            cheques: flag(c, "cheques"),
            made_goods: flag(c, "made_goods"),
            melted_misc: flag(c, "melted_misc"),
            coin_stock: flag(c, "coin_stock"),
            coin_account: flag(c, "coin_account"),
            stones: flag(c, "stones"),
            silver: flag(c, "silver"),
            platinum: flag(c, "platinum"),
        },
        coin_codes,
        archive_documents: flag(input, "archive_documents"),
        archive_parties_no_carry: flag(input, "archive_parties_no_carry"),
    })
}

/// Which part of the one gold stock balance a group stands for. The ledger keeps gold stock as a
/// single fine-milligram balance; the records tell what it is made of.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Part {
    /// not split (every other account, or a stock balance with a party)
    Whole,
    /// on-hand single-piece tags
    Tags,
    /// on-hand tags that stand for several pieces (goods made in batches)
    MadeGoods,
    /// what the ledger holds beyond the tagged pieces: melted and miscellaneous metal
    Melted,
}

/// One (account, unit, party) balance up to the cutoff.
struct Group {
    account: Uuid,
    key: String,
    unit: String,
    commodity: bool,
    party: Option<Uuid>,
    net: i128,
    base: i128,
    /// a cash box or bank account (system or not)
    cash: bool,
    part: Part,
    /// the karat of a tag part (0 = none), kept so the weights stay per karat
    karat: i64,
}

/// The ledger accounts of every cash box and bank account the business has.
async fn cash_accounts(ctx: &Ctx) -> Result<Vec<Uuid>> {
    let boxes = st::list_all(ctx, "money", "cash_account", None, &[]).await?;
    Ok(boxes
        .iter()
        .filter_map(|b| st::uuid_of(b, "account"))
        .collect())
}

async fn groups(ctx: &Ctx, cutoff: &str) -> Result<Vec<Group>> {
    let cash_ids = cash_accounts(ctx).await?;
    let mut tx = sql::read_tx(ctx).await?;
    let l = sql::table(ctx, "ledger", "journal_line")?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let a = sql::table(ctx, "ledger", "account")?;
    let u = sql::table(ctx, "ledger", "unit")?;
    let keys: Vec<String> = KEYS.iter().map(|k| (*k).to_string()).collect();
    let rows = sqlx::query(sqlx::AssertSqlSafe(format!(
        "select a.id as aid, coalesce(a.system_key, '') as k, u.code as u, u.kind::text as kind, l.party as p, \
                coalesce(sum(l.debit_minor - l.credit_minor), 0)::text as n, \
                coalesce(sum(l.base_debit_minor - l.base_credit_minor), 0)::text as b \
         from {l} l join {e} e on e.id = l.entry \
                    join {a} a on a.id = l.account join {u} u on u.id = l.unit \
         where e.state in {} and e.date <= $1::date \
                and (a.system_key = any($2) or a.id = any($3)) \
         group by a.id, a.system_key, u.code, u.kind, l.party",
        sql::COUNTED_STATES
    )))
    .bind(cutoff)
    .bind(&keys)
    .bind(&cash_ids)
    .fetch_all(tx.conn())
    .await?;
    tx.commit().await?;
    let mut out = Vec::with_capacity(rows.len());
    for r in rows {
        let aid: Uuid = sqlx::Row::try_get(&r, "aid")?;
        let k: String = sqlx::Row::try_get(&r, "k")?;
        let un: String = sqlx::Row::try_get(&r, "u")?;
        let kind: String = sqlx::Row::try_get(&r, "kind")?;
        let party: Option<Uuid> = sqlx::Row::try_get(&r, "p")?;
        let n: String = sqlx::Row::try_get(&r, "n")?;
        let b: String = sqlx::Row::try_get(&r, "b")?;
        let cash =
            matches!(k.as_str(), "cash" | "bank") || (k.is_empty() && cash_ids.contains(&aid));
        out.push(Group {
            account: aid,
            key: k,
            unit: un,
            commodity: kind == "commodity",
            party,
            net: parse_minor(&n)?,
            base: parse_minor(&b)?,
            cash,
            part: Part::Whole,
            karat: 0,
        });
    }
    let mut out = split_stock(ctx, out).await?;
    out.sort_by(|x, y| {
        (x.account, &x.unit, x.party, x.part, x.karat)
            .cmp(&(y.account, &y.unit, y.party, y.part, y.karat))
    });
    Ok(out)
}

/// Split the fine-gold stock balance into tags, made goods and melted/misc, each tag part per
/// karat, from the on-hand tag records. Tag records have no history, so the parts are capped at
/// the ledger balance at the cutoff; whatever is left is melted/misc. The parts add up to the
/// balance exactly (integers, the base value shared by weight, the rounding left to the last).
async fn split_stock(ctx: &Ctx, all: Vec<Group>) -> Result<Vec<Group>> {
    let is_stock = |g: &Group| g.key == "gold_stock" && g.unit == XAU && g.party.is_none();
    if !all.iter().any(is_stock) {
        return Ok(all);
    }
    let p = purity(ctx).await?;
    let tags = st::list_all(ctx, APP, "tag", None, &[]).await?;
    let mut single: BTreeMap<i64, i128> = BTreeMap::new();
    let mut made: BTreeMap<i64, i128> = BTreeMap::new();
    for t in tags.iter().filter(|t| {
        on_hand(st::str_of(t, "status")) && matches!(st::str_of(t, "metal"), None | Some("gold"))
    }) {
        let karat = st::int_of(t, "karat").unwrap_or(0);
        let fine = p.fine(rec_mg(t, "weight"), karat);
        let into = if st::int_of(t, "count").unwrap_or(1) > 1 {
            &mut made
        } else {
            &mut single
        };
        *into.entry(karat).or_default() += fine;
    }
    let mut out = Vec::with_capacity(all.len() + 4);
    for g in all {
        if !is_stock(&g) || g.net <= 0 {
            out.push(g);
            continue;
        }
        let mut rest = g.net;
        let mut parts: Vec<(Part, i64, i128)> = Vec::new();
        for (part, map) in [(Part::Tags, &single), (Part::MadeGoods, &made)] {
            for (karat, fine) in map {
                let take = (*fine).min(rest).max(0);
                if take > 0 {
                    parts.push((part, *karat, take));
                    rest -= take;
                }
            }
        }
        if rest > 0 {
            parts.push((Part::Melted, 0, rest));
        }
        let mut base_left = g.base;
        let last = parts.len() - 1;
        for (i, (part, karat, take)) in parts.into_iter().enumerate() {
            let base = if i == last {
                base_left
            } else {
                g.base * take / g.net
            };
            base_left -= base;
            out.push(Group {
                account: g.account,
                key: g.key.clone(),
                unit: g.unit.clone(),
                commodity: g.commodity,
                party: None,
                net: take,
                base,
                cash: false,
                part,
                karat,
            });
        }
    }
    Ok(out)
}

/// The ledger unit codes of the coins named by `coin_codes` (coin record ids); `None` = all coins.
async fn coin_units(ctx: &Ctx, o: &Options) -> Result<Option<HashSet<String>>> {
    if o.coin_codes.is_empty() {
        return Ok(None);
    }
    let wanted: HashSet<&str> = o.coin_codes.iter().map(String::as_str).collect();
    let coins = st::list_all(ctx, APP, "coin", None, &[]).await?;
    let mut out = HashSet::new();
    for c in &coins {
        let id = st::id_of(c)?.to_string();
        let code = st::str_of(c, "code").unwrap_or("");
        if (wanted.contains(id.as_str()) || wanted.contains(code))
            && let Some(u) = st::str_of(c, "unit_code")
        {
            out.insert(u.to_string());
        }
    }
    Ok(Some(out))
}

fn wanted(c: &Carry, coins: &Option<HashSet<String>>, g: &Group) -> bool {
    if g.cash {
        return c.bank_balances;
    }
    let coin_ok = coins.as_ref().is_none_or(|s| s.contains(&g.unit));
    match g.key.as_str() {
        "gold_party" | "ar" | "ap" => c.party_balances,
        "cheques_on_hand" | "cheques_payable" => c.cheques,
        "gold_stock" => match g.unit.as_str() {
            XAU => match g.part {
                Part::Whole => c.tags || c.made_goods || c.melted_misc,
                Part::Tags => c.tags,
                Part::MadeGoods => c.made_goods,
                Part::Melted => c.melted_misc,
            },
            XAG => c.silver,
            XPT => c.platinum,
            _ => false,
        },
        "coin_stock" => c.coin_stock && coin_ok,
        "coin_party" => c.coin_account && coin_ok,
        "stone_stock" => c.stones,
        _ => false,
    }
}

fn is_party_key(k: &str) -> bool {
    matches!(k, "gold_party" | "ar" | "ap" | "coin_party")
}

/// The documents a closing would seal: (vouchers, tag documents).
async fn documents(
    ctx: &Ctx,
    o: &Options,
) -> Result<(Vec<sotun_store::Record>, Vec<sotun_store::Record>)> {
    let in_range = |r: &sotun_store::Record| {
        !o.cutoff.is_empty()
            && !st::bool_of(r, "archived")
            && st::str_of(r, "date").unwrap_or("") <= o.cutoff.as_str()
    };
    let vouchers = if o.scope_all && o.archive_documents {
        st::list_all(ctx, APP, "voucher", Some(json!({ "state": "posted" })), &[])
            .await?
            .into_iter()
            .filter(&in_range)
            .collect()
    } else {
        Vec::new()
    };
    let tag_docs = if o.archive_documents || !o.scope_all {
        st::list_all(ctx, APP, "tag_doc", None, &[])
            .await?
            .into_iter()
            .filter(&in_range)
            .collect()
    } else {
        Vec::new()
    };
    Ok((vouchers, tag_docs))
}

struct Plan {
    documents: usize,
    tag_documents: usize,
    parties: usize,
    party_balances: usize,
    blocked: Vec<String>,
}

async fn plan(ctx: &Ctx, o: &Options) -> Result<(Plan, Vec<Group>)> {
    let mut blocked = Vec::new();
    if o.cutoff.is_empty() {
        blocked.push("gold.closing.cutoff_required".to_string());
    }
    if !o.cutoff.is_empty() {
        // A new closing must cut off strictly after the latest existing one (ISO dates sort as text).
        let last = st::list_all(ctx, APP, "closing", None, &[]).await?;
        let latest = last
            .iter()
            .filter_map(|r| st::str_of(r, "cutoff"))
            .max()
            .unwrap_or("");
        if !latest.is_empty() && o.cutoff.as_str() <= latest {
            blocked.push("gold.closing.cutoff_not_after_last".to_string());
        }
    }
    let all = if o.cutoff.is_empty() {
        Vec::new()
    } else {
        groups(ctx, &o.cutoff).await?
    };
    let (vouchers, tag_docs) = documents(ctx, o).await?;
    let mut parties: HashSet<Uuid> = HashSet::new();
    let mut open: HashSet<Uuid> = HashSet::new();
    let mut by_party: BTreeMap<(Uuid, String), i128> = BTreeMap::new();
    for g in all.iter().filter(|g| is_party_key(&g.key)) {
        if let Some(p) = g.party {
            parties.insert(p);
            *by_party.entry((p, g.unit.clone())).or_default() += g.net;
        }
    }
    for ((p, _), n) in &by_party {
        if *n != 0 {
            open.insert(*p);
        }
    }
    // Holdings kept as records, not ledger lines (held items, forward deals, consignments): a party
    // with one still open is not settled, so it cannot be archived without carrying.
    for (model, open_when) in [
        ("custody", "settled_date"),
        ("commitment", "settled_date"),
        ("consignment", "status"),
    ] {
        for r in st::list_all(ctx, APP, model, None, &[]).await? {
            let is_open = match open_when {
                "status" => st::str_of(&r, "status") == Some("open"),
                f => st::str_of(&r, f).is_none_or(str::is_empty),
            };
            if let (true, Some(p)) = (is_open, st::uuid_of(&r, "party")) {
                parties.insert(p);
                open.insert(p);
            }
        }
    }
    if o.archive_parties_no_carry && !open.is_empty() {
        blocked.push("gold.closing.balance_not_zero".to_string());
    }
    Ok((
        Plan {
            documents: vouchers.len(),
            tag_documents: tag_docs.len(),
            parties: parties.len(),
            party_balances: open.len(),
            blocked,
        },
        all,
    ))
}

/// `sb_gold.closing.preview`: what a closing with these options would touch.
pub async fn preview(ctx: &Ctx, input: &Value) -> Result<Value> {
    let o = read_options(input)?;
    let (p, _) = plan(ctx, &o).await?;
    Ok(json!({
        "documents": p.documents,
        "tag_documents": p.tag_documents,
        "parties": p.parties,
        "party_balances": p.party_balances,
        "blocked": p.blocked,
    }))
}

/// `sb_gold.closing.apply`: carry the balances forward, seal the old documents, record `CL-n`.
pub async fn apply(ctx: &Ctx, input: &Value) -> Result<Value> {
    sarbast_posting::modules::require(ctx, "gold").await?;
    sotun_engine::unit(ctx, apply_in_unit(ctx, input)).await
}

async fn series_number(ctx: &Ctx) -> Result<String> {
    let rec = json!({ "key": SERIES, "prefix": "CL-", "next": 1, "padding": 4 });
    match st::create(ctx, "setup", "number_series", &st::rec(rec), &[]).await {
        Ok(_) => {}
        Err(e) if st::is_duplicate(&e) => {}
        Err(e) => return Err(sarbast_posting::errors::map_store(e)),
    }
    Ok(numbering::next(ctx, SERIES).await?.text)
}

fn line(
    debit: bool,
    acct: AccountRef,
    g: &Group,
    party: Option<Uuid>,
    base_unit: &str,
) -> LineDraft {
    let amt = g.net.abs();
    let mut l = if debit {
        LineDraft::dr(acct, &g.unit, amt)
    } else {
        LineDraft::cr(acct, &g.unit, amt)
    };
    match g.part {
        Part::Whole => {}
        Part::Tags => l = l.memo(&format!("tags {}k", g.karat)),
        Part::MadeGoods => l = l.memo(&format!("made goods {}k", g.karat)),
        Part::Melted => l = l.memo("melted and misc"),
    }
    if g.unit != base_unit {
        let b = if g.base.signum() == g.net.signum() {
            g.base.abs()
        } else {
            0
        };
        l = l.with_base(b);
    }
    if let Some(p) = party {
        l = l.party(p);
    }
    l
}

async fn apply_in_unit(ctx: &Ctx, input: &Value) -> Result<Value> {
    let o = read_options(input)?;
    let (p, all) = plan(ctx, &o).await?;
    if let Some(code) = p.blocked.first() {
        return Err(field_err("options", code, "the closing is blocked"));
    }
    ensure_books(ctx).await?;
    let base = base_code(ctx).await?;
    let coins = coin_units(ctx, &o).await?;
    let carried: Vec<&Group> = if o.archive_documents {
        all.iter()
            .filter(|g| g.net != 0 && wanted(&o.carry, &coins, g))
            .collect()
    } else {
        Vec::new()
    };
    let (vouchers, tag_docs) = documents(ctx, &o).await?;
    let carry_date = carry_date(ctx, &o).await?;
    let id = Uuid::now_v7();
    let number = series_number(ctx).await?;
    let mut first = (None, None);
    for (n, part) in carried.chunks(CHUNK).enumerate() {
        let mut out_lines = Vec::with_capacity(part.len() * 2);
        let mut in_lines = Vec::with_capacity(part.len() * 2);
        for g in part {
            let clear = if g.commodity {
                "gold_opening"
            } else {
                "opening_balance"
            };
            let debit = g.net > 0;
            // zero the old balance at the cutoff, set it again at the carry date
            out_lines.push(line(!debit, AccountRef::Id(g.account), g, g.party, &base));
            out_lines.push(line(debit, AccountRef::key(clear), g, None, &base));
            in_lines.push(line(debit, AccountRef::Id(g.account), g, g.party, &base));
            in_lines.push(line(!debit, AccountRef::key(clear), g, None, &base));
        }
        for (date, purpose, lines) in [
            (o.cutoff.clone(), "closing_out", out_lines),
            (carry_date.clone(), "closing_in", in_lines),
        ] {
            let entry = post(
                ctx,
                EntryDraft {
                    date,
                    memo: format!("Closing {number}"),
                    source_kind: SOURCE_KIND.into(),
                    source_id: format!("{id}|{n}"),
                    purpose: purpose.into(),
                    number: None,
                    lines,
                    ..Default::default()
                },
            )
            .await?;
            set_archived(ctx, entry.id).await?;
            let slot = if purpose == "closing_out" {
                &mut first.0
            } else {
                &mut first.1
            };
            if slot.is_none() {
                *slot = Some(entry.id);
            }
        }
    }
    // seal the documents and their journal entries
    for v in &vouchers {
        let vid = st::id_of(v)?;
        if let Some(e) = st::uuid_of(v, "journal_entry") {
            set_archived(ctx, e).await?;
        }
        seal(ctx, "voucher", vid, &number).await?;
    }
    for d in &tag_docs {
        seal(ctx, "tag_doc", st::id_of(d)?, &number).await?;
    }
    // parties with nothing to carry: archive them (inactive) so they leave the lists
    let mut archived_parties = 0usize;
    if o.archive_parties_no_carry {
        let mut ids: HashSet<Uuid> = HashSet::new();
        for g in all.iter().filter(|g| is_party_key(&g.key)) {
            if let Some(pid) = g.party {
                ids.insert(pid);
            }
        }
        for pid in ids {
            if deactivate_party(ctx, pid).await? {
                archived_parties += 1;
            }
        }
    }
    let archived_documents = vouchers.len() + tag_docs.len();
    let date = today(ctx).await?;
    let rec = json!({
        "number": number,
        "date": date,
        "cutoff": o.cutoff,
        "scope": if o.scope_all { "all" } else { "tags_only" },
        "archived_documents": archived_documents,
        "archived_parties": archived_parties,
        "carried_lines": carried.len(),
        "options": input,
        "closing_entry": first.0,
        "opening_entry": first.1,
    });
    let made = st::create(ctx, APP, "closing", &st::rec(rec), &[]).await?;
    Ok(json!({
        "id": st::id_of(&made)?,
        "number": number,
        "date": date,
        "cutoff": o.cutoff,
        "scope": if o.scope_all { "all" } else { "tags_only" },
        "archived_documents": archived_documents,
        "archived_parties": archived_parties,
        "carried_lines": carried.len(),
    }))
}

/// The date the carried balances open on: the day after the cutoff, or the first booked day.
async fn carry_date(ctx: &Ctx, o: &Options) -> Result<String> {
    let mut tx = sql::read_tx(ctx).await?;
    let e = sql::table(ctx, "ledger", "journal_entry")?;
    let q = if o.carry_head {
        format!(
            "select coalesce(min(date)::text, $1) as d from {e} where state in {}",
            sql::COUNTED_STATES
        )
    } else {
        "select ($1::date + 1)::text as d".to_string()
    };
    let row = sqlx::query(sqlx::AssertSqlSafe(q))
        .bind(&o.cutoff)
        .fetch_one(tx.conn())
        .await?;
    let d: String = sqlx::Row::try_get(&row, "d")?;
    tx.commit().await?;
    Ok(d)
}

async fn seal(ctx: &Ctx, model: &str, id: Uuid, number: &str) -> Result<()> {
    let mut tries = 0;
    loop {
        let cur = st::get(ctx, APP, model, id).await?;
        let patch = st::rec(json!({ "archived": true, "archived_by": number }));
        match st::update(
            ctx,
            APP,
            model,
            id,
            st::version_of(&cur),
            &patch,
            &["archived"],
        )
        .await
        {
            Ok(_) => return Ok(()),
            Err(e) if st::is_stale(&e) && tries < 5 => tries += 1,
            Err(e) => return Err(e),
        }
    }
}

async fn deactivate_party(ctx: &Ctx, id: Uuid) -> Result<bool> {
    let mut tries = 0;
    loop {
        let cur = st::get(ctx, "party", "party", id).await?;
        if cur.get("active").and_then(Value::as_bool) == Some(false) {
            return Ok(false);
        }
        let patch = st::rec(json!({ "active": false }));
        match st::update(ctx, "party", "party", id, st::version_of(&cur), &patch, &[]).await {
            Ok(_) => return Ok(true),
            Err(e) if st::is_stale(&e) && tries < 5 => tries += 1,
            Err(e) => return Err(e),
        }
    }
}

/// `sb_gold.closing.list`: the closings, newest first.
pub async fn list(ctx: &Ctx) -> Result<Value> {
    let recs = st::list_all(ctx, APP, "closing", None, &["-number"]).await?;
    let mut out = Vec::with_capacity(recs.len());
    for r in &recs {
        out.push(json!({
            "id": st::id_of(r)?,
            "number": st::str_of(r, "number").unwrap_or(""),
            "date": st::str_of(r, "date").unwrap_or(""),
            "cutoff": st::str_of(r, "cutoff").unwrap_or(""),
            "scope": st::str_of(r, "scope").unwrap_or("all"),
            "archived_documents": st::int_of(r, "archived_documents").unwrap_or(0),
            "archived_parties": st::int_of(r, "archived_parties").unwrap_or(0),
            "carried_lines": st::int_of(r, "carried_lines").unwrap_or(0),
        }));
    }
    Ok(Value::Array(out))
}

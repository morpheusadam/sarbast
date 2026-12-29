//! The reports a shop asks for beyond the core ones (`sb_trade.report.<key>`): what was bought
//! from whom, who sold what and when, what is still unpaid, discounts and returns. Sales and
//! purchases are posted invoices less their returns, in base-unit amounts.

use std::collections::{BTreeMap, HashMap};

use rust_decimal::Decimal;
use sarbast_party::util::{base_unit_code, dec_str, money};
use sarbast_posting::{Code, clock, sql};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_types::Result;
use sqlx::Row;
use sqlx::postgres::PgRow;
use uuid::Uuid;

/// The reports of this module, by key.
pub const KEYS: [&str; 10] = [
    "purchases_by_supplier",
    "purchases_by_item",
    "sales_by_category",
    "sales_by_seller",
    "sales_by_hour",
    "sales_by_weekday",
    "unpaid_invoices",
    "discounts_given",
    "returns",
    "sold_without_cost",
];

/// `from` and `to` required.
pub fn schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["from", "to"],
        "properties": {
            "id": { "type": "string" },
            "from": { "type": "string", "format": "date" },
            "to": { "type": "string", "format": "date" },
            "calendar": { "type": "string" }
        }
    })
}

/// What one report answers, before the id and the period are added.
struct Body {
    columns: Vec<Value>,
    rows: Vec<Value>,
    totals: Value,
    /// Column of the bar labels and of the values; none draws no chart.
    chart: Option<(&'static str, &'static str)>,
}

/// Run report `key`.
pub async fn run(ctx: &Ctx, key: &str, input: &Value) -> Result<Value> {
    let date = |k: &str| {
        sarbast_posting::posting::check_date(input.get(k).and_then(Value::as_str).unwrap_or(""))
    };
    let (from, to) = (date("from")?, date("to")?);
    if from > to {
        return Err(Code::Validation.with("`from` is after `to`", &[("field", "from".into())]));
    }
    let unit = base_unit_code(ctx).await?;
    let q = Q {
        ctx,
        unit: &unit,
        from: &from,
        to: &to,
        inv: sql::table(ctx, "trade", "invoice")?,
        lines: sql::table(ctx, "trade", "invoice_line")?,
        items: sql::table(ctx, "stock", "item")?,
        parties: sql::table(ctx, "party", "party")?,
    };
    let body = match key {
        "purchases_by_supplier" => q.purchases_by_supplier().await?,
        "purchases_by_item" => q.purchases_by_item().await?,
        "sales_by_category" => q.sales_by_category().await?,
        "sales_by_seller" => q.sales_by_seller().await?,
        "sales_by_hour" => q.sales_by_time(false).await?,
        "sales_by_weekday" => q.sales_by_time(true).await?,
        "unpaid_invoices" => q.invoices("unpaid").await?,
        "discounts_given" => q.invoices("discounts").await?,
        "returns" => q.invoices("returns").await?,
        "sold_without_cost" => q.sold_without_cost().await?,
        _ => return Err(Code::NotFound.with("no such report", &[("id", key.into())])),
    };
    let chart = match body.chart {
        Some((label, value)) => json!({ "kind": "bar", "label_key": label, "value_key": value }),
        None => Value::Null,
    };
    let mut out = json!({
        "id": input.get("id").and_then(Value::as_str).unwrap_or(key),
        "from": from,
        "to": to,
        "columns": body.columns,
        "rows": body.rows,
        "totals": body.totals,
        "chart": chart,
    });
    if key == "unpaid_invoices" {
        out["as_of"] = json!(true);
    }
    Ok(out)
}

fn col(key: &str, label: &str, kind: &str) -> Value {
    json!({ "key": key, "label": label, "kind": kind })
}

fn int(r: &PgRow, k: &str) -> i128 {
    r.get::<Option<String>, _>(k)
        .and_then(|s| s.parse().ok())
        .unwrap_or(0)
}

fn dec(r: &PgRow, k: &str) -> Decimal {
    r.get::<Option<String>, _>(k)
        .and_then(|s| s.parse().ok())
        .unwrap_or(Decimal::ZERO)
}

fn text(r: &PgRow, k: &str) -> String {
    r.get::<Option<String>, _>(k).unwrap_or_default()
}

/// The document type an invoice row opens.
fn doc_type(kind: &str) -> &'static str {
    if kind.starts_with("purchase") {
        "purchase"
    } else {
        "sale"
    }
}

/// `+col` for `plus` invoices, `-col` for `minus` ones.
fn signed(plus: &str, minus: &str, col: &str) -> String {
    format!(
        "sum(case when i.kind = '{plus}' then {col} when i.kind = '{minus}' then -{col} else 0 end)::text"
    )
}

/// The posted invoices of the period.
const IN_PERIOD: &str = "i.state = 'posted' and i.archived_at is null and i.\"date\" >= $1::date and i.\"date\" <= $2::date";

struct Q<'a> {
    ctx: &'a Ctx,
    unit: &'a str,
    from: &'a str,
    to: &'a str,
    inv: String,
    lines: String,
    items: String,
    parties: String,
}

impl Q<'_> {
    /// Rows of a query that takes the period as `$1` and `$2`.
    async fn fetch(&self, query: String) -> Result<Vec<PgRow>> {
        let mut tx = sql::read_tx(self.ctx).await?;
        let rows = sqlx::query(sqlx::AssertSqlSafe(query))
            .bind(self.from)
            .bind(self.to)
            .fetch_all(tx.conn())
            .await?;
        tx.commit().await?;
        Ok(rows)
    }

    fn money(&self, n: i128) -> Value {
        money(self.unit, n)
    }

    /// What the posted returns of invoice `i` took off the debt: their value less what was paid back.
    fn returned_unpaid(&self) -> String {
        format!(
            "coalesce((select sum(r.total_minor - r.paid_minor) from {i} r where r.return_of = i.id \
               and r.state = 'posted' and r.archived_at is null), 0)",
            i = self.inv
        )
    }

    async fn purchases_by_supplier(&self) -> Result<Body> {
        let (i, p) = (&self.inv, &self.parties);
        // goods sent back and not refunded are no longer owed
        let credit = self.returned_unpaid();
        let rows = self
            .fetch(format!(
                "select coalesce(p.name, '') as name, \
                        count(*) filter (where i.kind = 'purchase') as bills, {net} as n, \
                        sum(case when i.kind = 'purchase' \
                            then greatest(i.total_minor - i.paid_minor - {credit}, 0) else 0 end)::text as open \
                 from {i} i left join {p} p on p.id = i.party \
                 where {IN_PERIOD} and i.kind::text in ('purchase', 'purchase_return') \
                 group by i.party, p.name order by sum(case when i.kind = 'purchase' then i.total_minor else -i.total_minor end) desc, name",
                net = signed("purchase", "purchase_return", "i.total_minor"),
            ))
            .await?;
        let (mut bills, mut total, mut open) = (0i64, 0i128, 0i128);
        let out = rows
            .iter()
            .map(|r| {
                let (b, n, o) = (r.get::<i64, _>("bills"), int(r, "n"), int(r, "open"));
                bills += b;
                total += n;
                open += o;
                json!({ "name": text(r, "name"), "count": b.to_string(),
                        "amount": self.money(n), "open": self.money(o) })
            })
            .collect();
        Ok(Body {
            columns: vec![
                col("name", "party", "text"),
                col("count", "count", "qty"),
                col("amount", "bought", "money"),
                col("open", "unpaid", "money"),
            ],
            rows: out,
            totals: json!({ "name": "", "count": bills.to_string(),
                            "amount": self.money(total), "open": self.money(open) }),
            chart: Some(("name", "amount")),
        })
    }

    async fn purchases_by_item(&self) -> Result<Body> {
        let (i, l, t) = (&self.inv, &self.lines, &self.items);
        let rows = self
            .fetch(format!(
                "select coalesce(t.name, l.description, '') as name, {qty} as q, {net} as n \
                 from {l} l join {i} i on i.id = l.invoice left join {t} t on t.id = l.item \
                 where {IN_PERIOD} and l.archived_at is null \
                   and i.kind::text in ('purchase', 'purchase_return') \
                 group by 1 order by sum(case when i.kind = 'purchase' then l.line_total_minor else -l.line_total_minor end) desc, 1",
                qty = signed("purchase", "purchase_return", "l.qty"),
                net = signed("purchase", "purchase_return", "l.line_total_minor"),
            ))
            .await?;
        let mut total = 0i128;
        let out = rows
            .iter()
            .map(|r| {
                let (q, n) = (dec(r, "q"), int(r, "n"));
                total += n;
                let avg = (q > Decimal::ZERO)
                    .then(|| (Decimal::from_i128_with_scale(n, 0) / q).round().mantissa());
                json!({ "name": text(r, "name"), "qty": dec_str(q), "amount": self.money(n),
                        "avg": avg.map_or(json!(""), |v| self.money(v)) })
            })
            .collect();
        Ok(Body {
            columns: vec![
                col("name", "item", "text"),
                col("qty", "qty", "qty"),
                col("avg", "avg_buy", "money"),
                col("amount", "bought", "money"),
            ],
            rows: out,
            totals: json!({ "name": "", "amount": self.money(total) }),
            chart: Some(("name", "amount")),
        })
    }

    async fn sales_by_category(&self) -> Result<Body> {
        let (i, l, t) = (&self.inv, &self.lines, &self.items);
        let rows = self
            .fetch(format!(
                "select coalesce(t.category, '') as name, {qty} as q, {net} as n \
                 from {l} l join {i} i on i.id = l.invoice left join {t} t on t.id = l.item \
                 where {IN_PERIOD} and l.archived_at is null \
                   and i.kind::text in ('sale', 'sale_return') \
                 group by 1 order by sum(case when i.kind = 'sale' then l.line_total_minor else -l.line_total_minor end) desc, 1",
                qty = signed("sale", "sale_return", "l.qty"),
                net = signed("sale", "sale_return", "l.line_total_minor"),
            ))
            .await?;
        let total: i128 = rows.iter().map(|r| int(r, "n")).sum();
        let out = rows
            .iter()
            .map(|r| {
                let n = int(r, "n");
                let share = if total > 0 {
                    (Decimal::from_i128_with_scale(n * 100, 0)
                        / Decimal::from_i128_with_scale(total, 0))
                    .round_dp(1)
                    .normalize()
                    .to_string()
                } else {
                    String::new()
                };
                json!({ "name": text(r, "name"), "qty": dec_str(dec(r, "q")),
                        "amount": self.money(n), "share": share })
            })
            .collect();
        Ok(Body {
            columns: vec![
                col("name", "category", "text"),
                col("qty", "qty", "qty"),
                col("amount", "sold", "money"),
                col("share", "share", "pct"),
            ],
            rows: out,
            totals: json!({ "name": "", "amount": self.money(total) }),
            chart: Some(("name", "amount")),
        })
    }

    /// The seller named on the line, else whoever wrote the invoice.
    async fn sales_by_seller(&self) -> Result<Body> {
        let (i, l, p) = (&self.inv, &self.lines, &self.parties);
        let rows = self
            .fetch(format!(
                "select p.name as seller, case when p.id is null then i.created_by end as author, \
                        count(distinct i.id) filter (where i.kind = 'sale') as bills, {net} as n, \
                        sum(case when i.kind = 'sale_return' then l.line_total_minor else 0 end)::text as back \
                 from {l} l join {i} i on i.id = l.invoice left join {p} p on p.id = l.seller \
                 where {IN_PERIOD} and l.archived_at is null \
                   and i.kind::text in ('sale', 'sale_return') \
                 group by p.id, p.name, 2",
                net = signed("sale", "sale_return", "l.line_total_minor"),
            ))
            .await?;
        let names = member_names(self.ctx).await;
        let mut by_name: BTreeMap<String, (i64, i128, i128)> = BTreeMap::new();
        for r in &rows {
            let name = r.get::<Option<String>, _>("seller").unwrap_or_else(|| {
                r.get::<Option<Uuid>, _>("author")
                    .and_then(|u| names.get(&u).cloned())
                    .unwrap_or_default()
            });
            let e = by_name.entry(name).or_default();
            e.0 += r.get::<i64, _>("bills");
            e.1 += int(r, "n");
            e.2 += int(r, "back");
        }
        let mut sorted: Vec<_> = by_name.into_iter().collect();
        sorted.sort_by_key(|(_, v)| std::cmp::Reverse(v.1));
        let (mut bills, mut total, mut back) = (0i64, 0i128, 0i128);
        let out = sorted
            .into_iter()
            .map(|(name, (b, n, r))| {
                bills += b;
                total += n;
                back += r;
                json!({ "name": name, "count": b.to_string(),
                        "returns": self.money(r), "amount": self.money(n) })
            })
            .collect();
        Ok(Body {
            columns: vec![
                col("name", "seller", "text"),
                col("count", "count", "qty"),
                col("returns", "returns", "money"),
                col("amount", "sold", "money"),
            ],
            rows: out,
            totals: json!({ "name": "", "count": bills.to_string(),
                            "returns": self.money(back), "amount": self.money(total) }),
            chart: Some(("name", "amount")),
        })
    }

    /// Sale invoices by the hour they were written (the shop's clock), or by the weekday of their
    /// date (Saturday first).
    async fn sales_by_time(&self, weekday: bool) -> Result<Body> {
        let i = &self.inv;
        let bucket = if weekday {
            "(extract(dow from i.\"date\")::int + 1) % 7".to_string()
        } else {
            format!(
                "extract(hour from i.created_at at time zone '{}')::int",
                clock::zone(self.ctx).await?.replace('\'', "")
            )
        };
        let rows = self
            .fetch(format!(
                "select {bucket} as b, count(*) as bills, sum(i.total_minor)::text as n \
                 from {i} i where {IN_PERIOD} and i.kind = 'sale' group by 1 order by 1"
            ))
            .await?;
        let (mut bills, mut total) = (0i64, 0i128);
        let out = rows
            .iter()
            .map(|r| {
                let (b, c, n) = (r.get::<i32, _>("b"), r.get::<i64, _>("bills"), int(r, "n"));
                bills += c;
                total += n;
                let label = if weekday {
                    format!("weekday_{b}")
                } else {
                    format!("{b:02}:00")
                };
                json!({ "name": label, "count": c.to_string(), "amount": self.money(n) })
            })
            .collect();
        Ok(Body {
            columns: vec![
                if weekday {
                    col("name", "weekday", "enum")
                } else {
                    col("name", "hour", "text")
                },
                col("count", "count", "qty"),
                col("amount", "sold", "money"),
            ],
            rows: out,
            totals: json!({ "name": "", "count": bills.to_string(), "amount": self.money(total) }),
            chart: Some(("name", "amount")),
        })
    }

    /// One row per invoice: the unpaid ones, those with a discount, or the returns.
    async fn invoices(&self, which: &str) -> Result<Body> {
        let (i, p) = (&self.inv, &self.parties);
        let only = match which {
            "unpaid" => "i.kind = 'sale' and i.paid_minor < i.total_minor",
            "discounts" => "i.kind = 'sale' and i.discount_minor > 0",
            _ => "i.kind::text in ('sale_return', 'purchase_return')",
        };
        // goods taken back and not paid back are no longer owed
        let credit = self.returned_unpaid();
        let only = if which == "unpaid" {
            format!("{only} and i.total_minor - i.paid_minor > {credit}")
        } else {
            only.to_string()
        };
        // a debt does not age out of the list: everything up to the end date, whatever `from` says
        let period = if which == "unpaid" {
            "i.state = 'posted' and i.archived_at is null and $1::date is not null and i.\"date\" <= $2::date"
        } else {
            IN_PERIOD
        };
        // what the customer owes on their whole account: money received on account is only there
        let owes = format!(
            "coalesce((select sum(l.base_debit_minor - l.base_credit_minor) from {l} l \
               join {e} e on e.id = l.entry join {a} a on a.id = l.account \
               where l.party = i.party and a.system_key = 'ar' and e.state in {states} \
               and e.archived_at is null and l.archived_at is null), 0)",
            l = sql::table(self.ctx, "ledger", "journal_line")?,
            e = sql::table(self.ctx, "ledger", "journal_entry")?,
            a = sql::table(self.ctx, "ledger", "account")?,
            states = sql::COUNTED_STATES
        );
        let rows = self
            .fetch(format!(
                "select {owes}::text as owes, {credit}::text as credit, i.id as id, i.kind::text as kind, i.\"date\"::text as d, i.number as number, \
                        i.due_date::text as due, coalesce(p.name, '') as party, \
                        i.total_minor::text as total, i.paid_minor::text as paid, \
                        i.discount_minor::text as discount \
                 from {i} i left join {p} p on p.id = i.party \
                 where {period} and {only} order by i.\"date\", i.number"
            ))
            .await?;
        let (mut total, mut paid, mut discount, mut left) = (0i128, 0i128, 0i128, 0i128);
        let out = rows
            .iter()
            .map(|r| {
                let (t, y, c) = (int(r, "total"), int(r, "paid"), int(r, "discount"));
                let owed = (t - y - int(r, "credit")).max(0);
                total += t;
                paid += y;
                discount += c;
                left += owed;
                let kind = text(r, "kind");
                json!({
                    "date": text(r, "d"), "number": text(r, "number"), "party": text(r, "party"),
                    "due": text(r, "due"), "kind": kind, "total": self.money(t),
                    "paid": self.money(y), "left": self.money(owed),
                    "owes": self.money(int(r, "owes")),
                    "gross": self.money(t + c), "discount": self.money(c),
                    "doc_type": doc_type(&kind), "doc_id": r.get::<Uuid, _>("id"),
                })
            })
            .collect();
        let mut columns = vec![col("date", "date", "date"), col("number", "number", "text")];
        if which == "returns" {
            columns.push(col("kind", "kind", "enum"));
        }
        columns.push(col("party", "party", "text"));
        let totals = match which {
            "unpaid" => {
                columns.extend([
                    col("due", "due_date", "date"),
                    col("total", "total", "money"),
                    col("paid", "paid", "money"),
                    col("left", "unpaid", "money"),
                    col("owes", "owes_total", "money"),
                ]);
                json!({ "total": self.money(total), "paid": self.money(paid),
                        "left": self.money(left) })
            }
            "discounts" => {
                columns.extend([
                    col("gross", "before_discount", "money"),
                    col("discount", "discount", "money"),
                    col("total", "total", "money"),
                ]);
                json!({ "gross": self.money(total + discount),
                        "discount": self.money(discount), "total": self.money(total) })
            }
            _ => {
                columns.push(col("total", "amount", "money"));
                json!({ "total": self.money(total) })
            }
        };
        Ok(Body {
            columns,
            rows: out,
            totals,
            chart: None,
        })
    }

    /// The sale lines behind the profit warning: goods that left the stock at no cost.
    async fn sold_without_cost(&self) -> Result<Body> {
        let (i, l, t) = (&self.inv, &self.lines, &self.items);
        let m = sql::table(self.ctx, "stock", "stock_move")?;
        let rows = self
            .fetch(format!(
                "select i.id as id, i.\"date\"::text as d, i.number as number, \
                        coalesce(t.name, '') as name, m.qty::text as q, l.line_total_minor::text as n \
                 from {m} m join {i} i on i.id::text = split_part(m.source_id, ':', 1) \
                 join {l} l on l.invoice = i.id and l.seq = split_part(m.source_id, ':', 2)::int \
                      and l.archived_at is null \
                 left join {t} t on t.id = m.item \
                 where {IN_PERIOD} and i.kind = 'sale' and m.source_kind = 'trade.invoice' \
                   and m.direction = 'out' and m.unit_cost_minor = 0 and m.state = 'posted' \
                   and m.archived_at is null \
                 order by i.\"date\", i.number, l.seq"
            ))
            .await?;
        let mut total = 0i128;
        let out = rows
            .iter()
            .map(|r| {
                let n = int(r, "n");
                total += n;
                json!({
                    "date": text(r, "d"), "number": text(r, "number"), "name": text(r, "name"),
                    "qty": dec_str(dec(r, "q")), "amount": self.money(n),
                    "doc_type": "sale", "doc_id": r.get::<Uuid, _>("id"),
                })
            })
            .collect();
        Ok(Body {
            columns: vec![
                col("date", "date", "date"),
                col("number", "number", "text"),
                col("name", "item", "text"),
                col("qty", "qty", "qty"),
                col("amount", "sold", "money"),
            ],
            rows: out,
            totals: json!({ "amount": self.money(total) }),
            chart: None,
        })
    }
}

/// Display names of the company's users; empty when the member list is unavailable.
async fn member_names(ctx: &Ctx) -> HashMap<Uuid, String> {
    let Ok(out) = ctx
        .kernel()
        .execute(ctx.internal(), "sotun.member.list", json!({}))
        .await
    else {
        return Default::default();
    };
    out["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|m| {
            let id: Uuid = m["user_id"].as_str()?.parse().ok()?;
            let name = m["display_name"].as_str().filter(|s| !s.trim().is_empty());
            let email = m["email"].as_str().filter(|s| !s.trim().is_empty());
            Some((id, name.or(email)?.to_string()))
        })
        .collect()
}

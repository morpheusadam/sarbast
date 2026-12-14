//! Ready-made books for tests: units, a chart with every system account, periods, a company and
//! number series. Written through the store (Internal door), so it works for any area's tests.

use std::collections::HashMap;

use sarbast_posting::{keys, st};
use serde_json::json;
use sotun_kernel::Ctx;
use uuid::Uuid;

/// What `basic_books` created.
#[derive(Debug, Clone)]
pub struct Books {
    /// Currency unit `IQD`, scale 0.
    pub iqd: Uuid,
    /// Currency unit `USD`, scale 2.
    pub usd: Uuid,
    /// System key (`cash`, `ar`, ...) to the account id. Codes are 1100 + index in `keys::ALL`.
    pub accounts: HashMap<&'static str, Uuid>,
    /// A group (non-postable) account, code `1000`.
    pub group_account: Uuid,
    /// Period `2026`, open.
    pub open_period: Uuid,
    /// Period `2025`, closed.
    pub closed_period: Uuid,
}

impl Books {
    /// Account id of a system key. Panics for an unknown key (a test bug).
    pub fn account(&self, key: &str) -> Uuid {
        *self
            .accounts
            .get(key)
            .unwrap_or_else(|| panic!("no account for system key `{key}`"))
    }
}

async fn make(ctx: &Ctx, app: &str, model: &str, v: serde_json::Value) -> Uuid {
    let r = st::create(ctx, app, model, &st::rec(v), &[])
        .await
        .unwrap_or_else(|e| panic!("fixture {app}.{model}: {e}"));
    st::id_of(&r).expect("id")
}

/// Create the fixture books in the caller's workspace.
pub async fn basic_books(ctx: &Ctx) -> Books {
    let iqd = make(
        ctx,
        "ledger",
        "unit",
        json!({"code": "IQD", "name": "Iraqi dinar", "kind": "currency", "scale": 0}),
    )
    .await;
    let usd = make(
        ctx,
        "ledger",
        "unit",
        json!({"code": "USD", "name": "US dollar", "kind": "currency", "scale": 2}),
    )
    .await;

    let group_account = make(
        ctx,
        "ledger",
        "account",
        json!({"code": "1000", "name": "Assets", "type": "asset", "is_group": true}),
    )
    .await;

    let mut accounts = HashMap::new();
    for (i, key) in keys::ALL.iter().enumerate() {
        let ty = keys::account_type(key).expect("every system key has a type");
        let id = make(
            ctx,
            "ledger",
            "account",
            json!({
                "code": (1100 + i).to_string(),
                "name": key,
                "type": ty,
                "system_key": key,
                "unit": iqd.to_string(),
            }),
        )
        .await;
        accounts.insert(*key, id);
    }

    let open_period = make(
        ctx,
        "ledger",
        "period",
        json!({"code": "2026", "start_date": "2026-01-01", "end_date": "2026-12-31", "state": "open"}),
    )
    .await;
    let closed_period = make(
        ctx,
        "ledger",
        "period",
        json!({"code": "2025", "start_date": "2025-01-01", "end_date": "2025-12-31", "state": "closed"}),
    )
    .await;

    make(
        ctx,
        "setup",
        "company",
        json!({"name": "Test Co", "base_unit": iqd.to_string()}),
    )
    .await;
    for (key, prefix) in [
        ("journal", "J-"),
        ("invoice", "INV-"),
        ("payment", "PAY-"),
        ("sale", "S-"),
    ] {
        make(
            ctx,
            "setup",
            "number_series",
            json!({"key": key, "prefix": prefix, "next": 1, "padding": 6}),
        )
        .await;
    }

    Books {
        iqd,
        usd,
        accounts,
        group_account,
        open_period,
        closed_period,
    }
}

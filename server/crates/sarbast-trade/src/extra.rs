//! Extra costs of a purchase (freight, duty, unloading). They are part of what the goods cost:
//! spread over the stocked lines by value. Paid to the seller they are part of what is owed to
//! them, in the currency of the lines; paid to somebody else they leave a cash or bank account of
//! the base currency in the same entry.

use sarbast_posting::{AccountRef, Code, LineDraft, st};
use serde_json::{Value, json};
use sotun_kernel::Ctx;
use sotun_store::Record;
use sotun_types::Result;
use uuid::Uuid;

use crate::invoice::{Draft, field_err, in_str};

/// The most a single extra cost may be, in minor units.
const MAX: i128 = 1_000_000_000_000_000;

pub(crate) struct Extra {
    /// In base minor units once the draft is complete.
    pub(crate) minor: i128,
    /// The same in the document currency, when the seller is owed in it.
    doc_minor: Option<i128>,
    /// The cash or bank account that paid it; none = the seller is owed it.
    pub(crate) account: Option<Uuid>,
    /// The ledger account behind `account`.
    ledger: Option<Uuid>,
}

fn bad(path: &str, issue: &str, msg: &str) -> sotun_types::Error {
    field_err(Code::Validation, path, issue, msg)
}

async fn ledger_of(ctx: &Ctx, account: Uuid) -> Result<Uuid> {
    let cash = sarbast_money::common::cash_acc(ctx, Some(account), "extra_account_id").await?;
    let base = sarbast_money::common::base_unit(ctx).await?;
    if cash.unit_id.is_some() && cash.unit_id != base {
        return Err(bad(
            "extra_account_id",
            "invoice.extra.account_unit",
            "pay the extra cost from an account in the base currency",
        ));
    }
    cash.ledger_or("extra_account_id")
}

impl Extra {
    /// `extra_minor` and `extra_account_id` of a draft; none when there is no extra cost.
    pub(crate) async fn parse(ctx: &Ctx, input: &Value, kind: &str) -> Result<Option<Self>> {
        let minor = match input.get("extra_minor") {
            None | Some(Value::Null) => return Ok(None),
            Some(Value::String(s)) if s.trim().is_empty() => return Ok(None),
            Some(Value::String(s)) => s.trim().parse::<i128>().ok(),
            Some(v) => v.as_i64().map(i128::from),
        };
        let minor = minor
            .filter(|m| (0..=MAX).contains(m))
            .ok_or_else(|| bad("extra_minor", "validation", "not an amount"))?;
        if minor == 0 {
            return Ok(None);
        }
        if kind != "purchase" {
            return Err(bad(
                "extra_minor",
                "validation",
                "only a purchase carries extra costs",
            ));
        }
        let account = match in_str(input, "extra_account_id") {
            Some(s) => Some(
                Uuid::parse_str(s)
                    .map_err(|_| bad("extra_account_id", "validation", "not an account"))?,
            ),
            None => None,
        };
        if account.is_some() {
            // the cost leaves a cash box or bank: the same right as paying from the money screen
            sarbast_posting::shop_roles::require_money(ctx, "sb_money.payment.save").await?;
        }
        let ledger = match account {
            Some(a) => Some(ledger_of(ctx, a).await?),
            None => None,
        };
        Ok(Some(Self {
            minor,
            doc_minor: None,
            account,
            ledger,
        }))
    }

    pub(crate) fn check(&self, has_stock: bool) -> Result<()> {
        if has_stock {
            Ok(())
        } else {
            Err(bad(
                "extra_minor",
                "invoice.extra.no_stock",
                "there are no counted goods on this invoice to carry the extra cost",
            ))
        }
    }

    /// The seller is owed the extra in the document currency: add it to that debt and turn it
    /// into base money at the invoice's rate.
    pub(crate) async fn owe(&mut self, ctx: &Ctx, d: &mut Draft) -> Result<()> {
        let typed = self.minor;
        self.minor = d.add_owed(ctx, typed).await?;
        self.doc_minor = Some(typed);
        Ok(())
    }

    /// A stored extra cost the seller is owed, at the invoice's new rate.
    pub(crate) async fn owe_again(&mut self, ctx: &Ctx, d: &mut Draft) -> Result<()> {
        if let (None, Some(typed)) = (self.account, self.doc_minor) {
            self.minor = typed;
            self.owe(ctx, d).await?;
        }
        Ok(())
    }

    pub(crate) fn store(&self, head: &mut Value) {
        head["extra_minor"] = json!(self.minor.to_string());
        if let Some(a) = self.account {
            head["extra_account"] = json!(a.to_string());
        }
        if let Some(v) = self.doc_minor {
            head["extra_doc_minor"] = json!(v.to_string());
        }
    }

    pub(crate) async fn stored(ctx: &Ctx, inv: &Record) -> Result<Option<Self>> {
        let minor = st::minor_of(inv, "extra_minor");
        if minor == 0 {
            return Ok(None);
        }
        let account = st::uuid_of(inv, "extra_account");
        let ledger = match account {
            Some(a) => Some(ledger_of(ctx, a).await?),
            None => None,
        };
        let doc_minor = st::minor_of(inv, "extra_doc_minor");
        Ok(Some(Self {
            minor,
            doc_minor: (doc_minor != 0).then_some(doc_minor),
            account,
            ledger,
        }))
    }

    /// The line that takes the money out, when somebody else than the seller was paid.
    pub(crate) fn paid_from(&self, base: &str) -> Option<LineDraft> {
        self.ledger
            .map(|a| LineDraft::cr(AccountRef::Id(a), base, self.minor))
    }

    /// `extra_minor` as a new version of this invoice takes it: in the currency of its lines,
    /// or of the books when it was paid from an account.
    pub(crate) fn input(inv: &Record, draft: &mut Value) {
        let base = st::minor_of(inv, "extra_minor");
        if base == 0 {
            return;
        }
        let doc = st::minor_of(inv, "extra_doc_minor");
        draft["extra_minor"] = json!(if doc != 0 { doc } else { base }.to_string());
        if let Some(a) = st::uuid_of(inv, "extra_account") {
            draft["extra_account_id"] = json!(a.to_string());
        }
    }

    /// The `extra` of `invoice.get`: what was typed and who got it.
    pub(crate) fn out(inv: &Record) -> Value {
        if st::minor_of(inv, "extra_minor") == 0 {
            return Value::Null;
        }
        json!({
            "base_minor": st::minor_of(inv, "extra_minor").to_string(),
            "doc_minor": match st::minor_of(inv, "extra_doc_minor") {
                0 => Value::Null,
                v => json!(v.to_string()),
            },
            "account_id": st::uuid_of(inv, "extra_account"),
        })
    }
}

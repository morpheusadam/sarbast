//! Per-user limits (TP-259): the company record keeps `user_limits`, a map from user id to
//! `{ "max_invoice_minor": "<digits>", "max_lines": "<digits>", "no_void": bool, "scale_only": bool, "enter_doc_number": bool }`. Owners and admins are never limited.
use serde_json::Value;
use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::errors::Code;
use crate::st;

/// The caller's limits entry, or `None` when the caller is unlimited.
async fn mine(ctx: &Ctx) -> Result<Option<Value>> {
    let roles = &ctx.principal.roles;
    if roles.iter().any(|r| r == "owner" || r == "admin") {
        return Ok(None);
    }
    let Some(uid) = ctx.principal.user_id else {
        return Ok(None);
    };
    let company = st::list(ctx, "setup", "company", None, &[], 1).await?;
    Ok(company
        .first()
        .and_then(|c| c.get("user_limits"))
        .and_then(|m| m.get(uid.to_string()))
        .cloned())
}

/// Refuse a document whose total is above the caller's cap.
pub async fn check_amount(ctx: &Ctx, total_minor: i128) -> Result<()> {
    let cap = mine(ctx).await?.and_then(|l| {
        l.get("max_invoice_minor")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<i128>().ok())
    });
    match cap {
        Some(c) if c > 0 && total_minor > c => Err(Code::Forbidden.with(
            "this document is above your amount limit",
            &[("limit_minor", c.to_string())],
        )),
        _ => Ok(()),
    }
}

/// Refuse a document whose discount is above the caller's percent cap (TP-028): `discount`
/// and `subtotal` are base minor units of the whole document.
pub async fn check_discount(ctx: &Ctx, subtotal_minor: i128, discount_minor: i128) -> Result<()> {
    if discount_minor <= 0 {
        return Ok(());
    }
    let cap = mine(ctx).await?.and_then(|l| {
        l.get("max_discount_pct")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<i128>().ok())
    });
    match cap {
        Some(c) if discount_minor * 100 > c * subtotal_minor => Err(Code::Forbidden.with(
            "this discount is above your limit",
            &[("limit_pct", c.to_string())],
        )),
        _ => Ok(()),
    }
}
/// Refuse a line whose discount is above the caller's per-line percent cap (TP-259): `gross`
/// is the line amount before its discount, both in base minor units.
pub async fn check_line_discount(ctx: &Ctx, gross_minor: i128, discount_minor: i128) -> Result<()> {
    if discount_minor <= 0 {
        return Ok(());
    }
    let cap = mine(ctx).await?.and_then(|l| {
        l.get("max_line_discount_pct")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<i128>().ok())
    });
    match cap {
        Some(c) if discount_minor * 100 > c * gross_minor => Err(Code::Forbidden.with(
            "a line discount is above your limit",
            &[("limit_pct", c.to_string())],
        )),
        _ => Ok(()),
    }
}
/// Refuse a document with more lines than the caller's cap (TP-259 add line).
pub async fn check_lines(ctx: &Ctx, lines: usize) -> Result<()> {
    let cap = mine(ctx).await?.and_then(|l| {
        l.get("max_lines")
            .and_then(Value::as_str)
            .and_then(|s| s.parse::<usize>().ok())
    });
    match cap {
        Some(c) if c > 0 && lines > c => Err(Code::Forbidden.with(
            "this document has more lines than your limit",
            &[("limit_lines", c.to_string())],
        )),
        _ => Ok(()),
    }
}
/// Refuse voiding when the caller is not allowed to void.
pub async fn check_void(ctx: &Ctx) -> Result<()> {
    let blocked = mine(ctx)
        .await?
        .and_then(|l| l.get("no_void").and_then(Value::as_bool))
        .unwrap_or(false);
    if blocked {
        return Err(Code::Forbidden.with("you are not allowed to void documents", &[]));
    }
    Ok(())
}

/// [`check_void`] for the reversals other than an invoice's (a receipt, a transfer, a cheque, an
/// entry), which honour the limit in Sales & Inventory only.
pub async fn check_reversal(ctx: &Ctx) -> Result<()> {
    if crate::shop_roles::shop_edition(ctx).await? {
        check_void(ctx).await?;
    }
    Ok(())
}

/// Refuse a typed weight when the caller must take every weight from the scale (TP-260).
pub async fn check_scale(ctx: &Ctx, from_scale: bool) -> Result<()> {
    if from_scale {
        return Ok(());
    }
    let only = mine(ctx)
        .await?
        .and_then(|l| l.get("scale_only").and_then(Value::as_bool))
        .unwrap_or(false);
    if only {
        return Err(Code::Forbidden.with("weights must be taken from the scale", &[]));
    }
    Ok(())
}

/// Refuse a document saved without a typed document number when the caller must enter one (TP-260).
pub async fn check_doc_number(ctx: &Ctx, typed: bool) -> Result<()> {
    if typed {
        return Ok(());
    }
    let must = mine(ctx)
        .await?
        .and_then(|l| l.get("enter_doc_number").and_then(Value::as_bool))
        .unwrap_or(false);
    if must {
        return Err(Code::Forbidden.with("you must enter the document number", &[]));
    }
    Ok(())
}

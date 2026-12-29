//! The two restricted roles of the Sales & Inventory edition. A seller (`shop.seller`) sells and
//! takes money; a storekeeper (`shop.keeper`) looks after goods and counts. Neither may see what
//! goods cost, so the capabilities they are allowed to call leave that out for them.

use sotun_kernel::Ctx;
use sotun_types::Result;

use crate::errors::Code;
use crate::modules::edition_profile;

pub const SELLER: &str = "shop.seller";
pub const KEEPER: &str = "shop.keeper";

/// True when every role the caller holds is a restricted shop role (or the bare `member`): any
/// other role, owner and admin included, lifts the restriction.
pub fn restricted(ctx: &Ctx) -> bool {
    let roles = &ctx.principal.roles;
    let shop = |r: &String| r == SELLER || r == KEEPER;
    roles.iter().any(shop) && roles.iter().all(|r| shop(r) || r == "member")
}

/// True in Sales & Inventory. The rules below that tighten a right apply there only: the other
/// editions keep theirs.
pub async fn shop_edition(ctx: &Ctx) -> Result<bool> {
    Ok(edition_profile(ctx).await? == "inventory")
}

/// Who sees what goods cost: buy prices and the value of stock. In Sales & Inventory this one
/// rule answers every reading command (the owner and those who run the stock or the trade);
/// `otherwise` is the calling command's answer in the other editions.
pub async fn sees_cost(ctx: &Ctx, otherwise: bool) -> Result<bool> {
    if !shop_edition(ctx).await? {
        return Ok(otherwise);
    }
    let p = &ctx.principal;
    Ok(p.is_tenant_admin() || p.has_role("stock.manager") || p.has_role("trade.manager"))
}

/// Sales & Inventory: money that a document moves by itself (a payment out, a payment taken back)
/// needs the same right as doing it from the money screen, named by `capability`.
pub async fn require_money(ctx: &Ctx, capability: &str) -> Result<()> {
    if shop_edition(ctx).await?
        && (restricted(ctx) || ctx.kernel().check_access(ctx, capability).is_err())
    {
        return Err(Code::Forbidden.with("your role may not move this money", &[]));
    }
    Ok(())
}

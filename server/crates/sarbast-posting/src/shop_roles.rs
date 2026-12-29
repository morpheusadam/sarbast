//! The two restricted roles of the Sales & Inventory edition. A seller (`shop.seller`) sells and
//! takes money; a storekeeper (`shop.keeper`) looks after goods and counts. Neither may see what
//! goods cost, so the capabilities they are allowed to call leave that out for them.

use sotun_kernel::Ctx;

pub const SELLER: &str = "shop.seller";
pub const KEEPER: &str = "shop.keeper";

/// True when every role the caller holds is a restricted shop role (or the bare `member`): any
/// other role, owner and admin included, lifts the restriction.
pub fn restricted(ctx: &Ctx) -> bool {
    let roles = &ctx.principal.roles;
    let shop = |r: &String| r == SELLER || r == KEEPER;
    roles.iter().any(shop) && roles.iter().all(|r| shop(r) || r == "member")
}

//! Seam for the gold inventory asset (D16): the moving-average cost of the metal on hand, which the
//! ledger carries only as weight. The gold area registers its valuation once; the ledger reports
//! ask for it, so they stay free of a gold dependency. Without a provider the value is 0.

use std::future::Future;
use std::pin::Pin;
use std::sync::OnceLock;

use sotun_kernel::Ctx;
use sotun_types::Result;

/// Boxed future of a valuation, in base minor units.
pub type Valuation<'a> = Pin<Box<dyn Future<Output = Result<i128>> + Send + 'a>>;

/// A valuation of the inventory as of a date (`None` = everything posted).
pub type Provider = for<'a> fn(&'a Ctx, Option<&'a str>) -> Valuation<'a>;

static PROVIDER: OnceLock<Provider> = OnceLock::new();

/// Register the valuation. The first registration wins; later ones are ignored.
pub fn register(p: Provider) {
    let _ = PROVIDER.set(p);
}

/// Base cost of the inventory on hand as of `as_of` (inclusive), 0 without a provider.
pub async fn base_cost(ctx: &Ctx, as_of: Option<&str>) -> Result<i128> {
    match PROVIDER.get() {
        Some(p) if crate::modules::is_enabled(ctx, "gold").await? => p(ctx, as_of).await,
        _ => Ok(0),
    }
}

/// Cost of goods sold from the three figures a period gives: purchases in the period, the
/// inventory at the start and the inventory at the end (periodic method on the moving average).
pub fn cogs(opening: i128, purchases: i128, closing: i128) -> i128 {
    opening + purchases - closing
}

#[cfg(test)]
mod tests {
    use super::cogs;

    #[test]
    fn cogs_is_opening_plus_purchases_less_closing() {
        // 10 g bought at 86.5885 USD/g (865.885), 4 g sold: closing keeps 6 g = 519.531
        assert_eq!(cogs(0, 865_885, 519_531), 346_354);
        assert_eq!(cogs(100, 0, 100), 0);
    }
}

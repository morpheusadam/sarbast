//! Seam for the gold valuation (D16): the ledger carries metal only as weight, so its money value
//! comes from here: the moving-average cost of the metal on hand, and the metal owed to and by
//! parties. The gold area registers its valuation once; the ledger reports ask for it, so they stay
//! free of a gold dependency. Without a provider every value is 0.

use std::future::Future;
use std::pin::Pin;
use std::sync::OnceLock;

use sotun_kernel::Ctx;
use sotun_types::Result;

/// The metal positions told in money, in base minor units.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Holding {
    /// Metal on hand at its moving-average cost.
    pub stock: i128,
    /// Metal parties owe the company.
    pub due_from: i128,
    /// Metal the company owes to parties.
    pub due_to: i128,
    /// Metal the company started with: capital, never profit.
    pub capital: i128,
}

impl Holding {
    /// What the metal adds to the result: assets less debts less the opening capital.
    pub fn net(&self) -> i128 {
        self.stock + self.due_from - self.due_to - self.capital
    }
}

/// Boxed future of a valuation.
pub type Valuation<'a> = Pin<Box<dyn Future<Output = Result<Holding>> + Send + 'a>>;

/// A valuation of the inventory as of a date (`None` = everything posted).
pub type Provider = for<'a> fn(&'a Ctx, Option<&'a str>) -> Valuation<'a>;

static PROVIDER: OnceLock<Provider> = OnceLock::new();

/// Register the valuation. The first registration wins; later ones are ignored.
pub fn register(p: Provider) {
    let _ = PROVIDER.set(p);
}

/// The metal positions as of `as_of` (inclusive), all 0 without a provider.
pub async fn holding(ctx: &Ctx, as_of: Option<&str>) -> Result<Holding> {
    match PROVIDER.get() {
        Some(p) if crate::modules::is_enabled(ctx, "gold").await? => p(ctx, as_of).await,
        _ => Ok(Holding::default()),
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

    /// Replay of a small Eqtesad-like gold ledger on the moving average (FLOW-8.5): every sale is
    /// costed at the average on hand, and the periodic method must give the same total.
    #[test]
    fn replay_matches_the_periodic_cogs_on_a_moving_average() {
        // (grams in thousandths, cost in minor): buy 10 g at 86.5885 USD/g
        let (mut weight, mut cost) = (10_000i128, 865_885i128);
        let mut purchases = 865_885i128;
        let mut sold_cost = 0i128;
        let sell = |w: &mut i128, c: &mut i128, g: i128| -> i128 {
            // cost of the grams sold = cost * g / weight, half away from zero
            let num = *c * g;
            let q = (2 * num + *w) / (2 * *w);
            *w -= g;
            *c -= q;
            q
        };
        sold_cost += sell(&mut weight, &mut cost, 4_000);
        assert_eq!(sold_cost, 346_354);
        assert_eq!((weight, cost), (6_000, 519_531));
        // buy 5 g at 90 USD/g, then sell 8 g at the new average
        weight += 5_000;
        cost += 450_000;
        purchases += 450_000;
        sold_cost += sell(&mut weight, &mut cost, 8_000);
        assert_eq!(sold_cost, 1_051_467);
        assert_eq!((weight, cost), (3_000, 264_418));
        assert_eq!(cogs(0, purchases, cost), sold_cost);
    }
}

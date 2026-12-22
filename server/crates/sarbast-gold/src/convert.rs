//! The one place gold conversions live (A2-GOLD-4): karat <-> fineness (parts of the basis) <->
//! fine weight, and gram <-> mithqal. Every gold path goes through these so a weight never
//! converts two ways. The rule is one: integer maths in milligrams, ties round half away from zero
//! (`Mode::HalfUp`, symmetric, so `fine_of(-w) == -fine_of(w)`), never a float and never a
//! truncation. Documents snapshot the values they compute, so changing a rule here only affects
//! documents created afterwards; posted documents keep what they stored.

use rust_decimal::Decimal;
use rust_decimal::prelude::ToPrimitive;
use sarbast_posting::num::round_decimal;
use sarbast_posting::{Mode, div_round};

/// The classical mithqal in milligrams (4.608 g) when the country profile sets none.
pub const DEFAULT_MITHQAL_MG: i128 = 4_608;

/// Fine metal (mg) of `weight_mg` at `bp` parts of `basis`.
pub fn fine_of(weight_mg: i128, bp: i128, basis: i128) -> i128 {
    div_round(weight_mg * bp, basis.max(1), Mode::HalfUp)
}

/// The weight of metal at `bp` parts of `basis` that holds `fine_mg` of fine metal.
pub fn weight_of_fine(fine_mg: i128, bp: i128, basis: i128) -> i128 {
    div_round(fine_mg * basis, bp.max(1), Mode::HalfUp)
}

/// Purity of `karat` (24 = pure) in parts of `basis`: 18k is 750 per mille, 7500 of 10 000.
pub fn bp_of_karat(karat: i64, basis: i128) -> i128 {
    div_round(i128::from(karat) * basis, 24, Mode::HalfUp)
}

/// The nearest karat (1 to 24) of a purity in parts of `basis`.
pub fn karat_of_bp(bp: i128, basis: i128) -> i64 {
    let k = div_round(bp * 24, basis.max(1), Mode::HalfUp).clamp(1, 24);
    i64::try_from(k).unwrap_or(24)
}

/// A purity typed per mille (`916.67`) as parts of ten thousand, half away from zero
/// (`916.67` -> `9167`, `741.25` -> `7413`). `None` when it does not fit.
pub fn bp_of_per_mille(per_mille: Decimal) -> Option<i128> {
    round_decimal(per_mille * Decimal::from(10), 0, Mode::HalfUp).to_i128()
}

/// A mithqal told in grams (`"4.608"`, `"5"`) as milligrams; `None` unless it is above zero.
pub fn mithqal_mg_of(grams: Decimal) -> Option<i128> {
    round_decimal(grams * Decimal::from(1000), 0, Mode::HalfUp)
        .to_i128()
        .filter(|mg| *mg > 0)
}

/// The price of one mithqal when a gram costs `per_gram` minor units.
pub fn mithqal_value(per_gram: i128, mithqal_mg: i128) -> i128 {
    div_round(per_gram * mithqal_mg, 1000, Mode::HalfUp)
}

#[cfg(test)]
mod tests {
    use super::*;

    // The formulas this helper replaced, kept here so the table below proves the move changed
    // no value any existing document can compute (every caller works on a weight above zero).
    fn old_fine_at(weight: i128, bp: i128, basis: i128) -> i128 {
        (weight * bp + basis / 2) / basis
    }
    fn old_fine(weight: i128, bp: i128, basis: i128) -> i128 {
        div_round(weight * bp, basis, Mode::HalfUp)
    }
    fn old_bp(karat: i64, basis: i128) -> i128 {
        div_round(i128::from(karat) * basis, 24, Mode::HalfUp)
    }
    fn old_karat(bp: i128, basis: i128) -> i128 {
        ((bp * 24 + basis / 2) / basis.max(1)).clamp(1, 24)
    }

    #[test]
    fn same_results_as_the_hand_rolled_formulas_for_positive_weights() {
        let weights = [
            1,
            2,
            3,
            5,
            7,
            10,
            99,
            100,
            333,
            999,
            1_000,
            4_608,
            5_000,
            12_345,
            99_500,
            100_000,
            123_457,
            1_000_000,
            987_654_321,
        ];
        for basis in [1_000, 10_000, 100_000] {
            for karat in 1..=24 {
                let bp = old_bp(karat, basis);
                assert_eq!(bp_of_karat(karat, basis), bp);
                assert_eq!(i128::from(karat_of_bp(bp, basis)), old_karat(bp, basis));
                for w in weights {
                    assert_eq!(fine_of(w, bp, basis), old_fine(w, bp, basis));
                    assert_eq!(fine_of(w, bp, basis), old_fine_at(w, bp, basis));
                }
            }
            for bp in [
                1, 416, 583, 750, 875, 916, 999, 1_000, 4_166, 7_413, 9_167, 9_999,
            ] {
                for w in weights {
                    assert_eq!(fine_of(w, bp, basis), old_fine_at(w, bp, basis));
                }
            }
        }
        // out-of-range purity still lands on the same karat as before
        for bp in [0, 1, 20_000] {
            assert_eq!(i128::from(karat_of_bp(bp, 10_000)), old_karat(bp, 10_000));
        }
    }

    #[test]
    fn mithqal_value_matches_the_old_constant_at_the_default() {
        for per_gram in [0, 1, 99, 100_000, 123_456, 9_999_999] {
            assert_eq!(
                mithqal_value(per_gram, DEFAULT_MITHQAL_MG),
                div_round(per_gram * 4_608, 1000, Mode::HalfUp)
            );
        }
    }

    #[test]
    fn rounds_half_away_from_zero_and_symmetric() {
        // 5 mg at 5000 of 10 000 is 2.5 mg
        assert_eq!(fine_of(5, 5000, 10_000), 3);
        assert_eq!(fine_of(-5, 5000, 10_000), -3);
        for w in [1, 7, 333, 99_500, 123_457] {
            for bp in [4166, 7413, 9167, 9999] {
                assert_eq!(fine_of(-w, bp, 10_000), -fine_of(w, bp, 10_000));
            }
        }
    }

    #[test]
    fn karat_purity_and_back() {
        assert_eq!(bp_of_karat(18, 10_000), 7500);
        assert_eq!(bp_of_karat(22, 10_000), 9167);
        assert_eq!(bp_of_karat(24, 10_000), 10_000);
        assert_eq!(karat_of_bp(7500, 10_000), 18);
        assert_eq!(karat_of_bp(9167, 10_000), 22);
        assert_eq!(karat_of_bp(1, 10_000), 1);
        assert_eq!(weight_of_fine(75, 7500, 10_000), 100);
    }

    #[test]
    fn per_mille_rounds_half_up() {
        let d = |s: &str| s.parse::<Decimal>().unwrap();
        assert_eq!(bp_of_per_mille(d("916.67")), Some(9167));
        assert_eq!(bp_of_per_mille(d("741.25")), Some(7413));
        assert_eq!(bp_of_per_mille(d("741.2")), Some(7412));
        assert_eq!(bp_of_per_mille(d("750")), Some(7500));
    }

    #[test]
    fn mithqal_follows_the_profile() {
        let d = |s: &str| s.parse::<Decimal>().unwrap();
        assert_eq!(mithqal_mg_of(d("4.608")), Some(4608));
        assert_eq!(mithqal_mg_of(d("5")), Some(5000));
        assert_eq!(mithqal_mg_of(d("0")), None);
        assert_eq!(mithqal_value(100_000, 4608), 460_800);
        assert_eq!(mithqal_value(100_000, 5000), 500_000);
    }
}

//! Fuzzy entity resolution against a snapshot of parties, items and accounts.

use crate::norm::{fold, lev};

#[derive(Clone, Debug)]
pub struct Party {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub phone_tail: String,
    pub balance_minor: i128,
    pub folds: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct Item {
    pub id: String,
    pub name: String,
    pub code: String,
    pub unit: String,
    pub sale_price_minor: i128,
    pub folds: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct Account {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub folds: Vec<String>,
}

#[derive(Clone, Debug, Default)]
pub struct Snapshot {
    pub parties: Vec<Party>,
    pub items: Vec<Item>,
    pub accounts: Vec<Account>,
}

pub fn folds_of(names: &[&str]) -> Vec<String> {
    names
        .iter()
        .map(|n| fold(&crate::norm::display(n)))
        .filter(|f| !f.is_empty())
        .collect()
}

/// Similarity of a folded query to a folded name, 0.0..=1.0.
pub fn score(q: &str, n: &str) -> f64 {
    if q.is_empty() || n.is_empty() {
        return 0.0;
    }
    if q == n {
        return 1.0;
    }
    let qt: Vec<&str> = q.split_whitespace().collect();
    let nt: Vec<&str> = n.split_whitespace().collect();
    let mut best = 0.0f64;
    if qt.iter().all(|t| nt.contains(t)) {
        best = best.max(0.7 + 0.25 * qt.len() as f64 / nt.len() as f64);
    } else if nt.iter().all(|t| qt.contains(t)) {
        best = best.max(0.7 + 0.25 * nt.len() as f64 / qt.len() as f64 - 0.05);
    }
    let (lq, ln) = (q.chars().count(), n.chars().count());
    let mx = lq.max(ln);
    if mx >= 4 {
        let d = lev(q, n) as f64;
        best = best.max((1.0 - d / mx as f64).max(0.0) * 0.98);
    }
    best
}

pub fn best(folds: &[String], q: &str) -> f64 {
    folds.iter().map(|f| score(q, f)).fold(0.0, f64::max)
}

fn rank<T: Clone>(all: &[T], q: &str, folds: impl Fn(&T) -> &Vec<String>) -> Vec<(f64, T)> {
    let mut v: Vec<(f64, T)> = all
        .iter()
        .map(|t| (best(folds(t), q), t.clone()))
        .filter(|(s, _)| *s >= 0.5)
        .collect();
    v.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));
    v
}

pub fn rank_parties(s: &Snapshot, q: &str) -> Vec<(f64, Party)> {
    rank(&s.parties, q, |p| &p.folds)
}
pub fn rank_items(s: &Snapshot, q: &str) -> Vec<(f64, Item)> {
    rank(&s.items, q, |p| &p.folds)
}
pub fn rank_accounts(s: &Snapshot, q: &str) -> Vec<(f64, Account)> {
    rank(&s.accounts, q, |p| &p.folds)
}

/// Auto-pick rule: top score >= 0.9 and gap to the runner-up >= 0.15.
pub fn pickable(scores: &[f64]) -> bool {
    match scores {
        [] => false,
        [a] => *a >= 0.9,
        [a, b, ..] => *a >= 0.9 && a - b >= 0.15,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exact_and_gap() {
        assert_eq!(score("علی احمدی", "علی احمدی"), 1.0);
        assert!(score("علی", "علی احمدی") < 0.9);
        assert!(pickable(&[1.0, 0.6]));
        assert!(!pickable(&[0.95, 0.9]));
        assert!(!pickable(&[0.8]));
    }
}

//! Quiet-window debouncer with injected time, so tests never sleep.
use std::collections::HashMap;
use std::hash::Hash;
use std::time::{Duration, Instant};

/// Every `touch` restarts the key's window; `take_due` returns keys quiet for their window.
/// A longer window already pending is kept (a OneDrive 10 s window is not cut short by a plain event).
#[derive(Debug)]
pub struct Debouncer<K: Eq + Hash + Clone> {
    due: HashMap<K, Instant>,
}

impl<K: Eq + Hash + Clone> Default for Debouncer<K> {
    fn default() -> Self {
        Self {
            due: HashMap::new(),
        }
    }
}

impl<K: Eq + Hash + Clone> Debouncer<K> {
    pub fn new() -> Self {
        Self::default()
    }
    pub fn touch(&mut self, key: K, now: Instant, quiet: Duration) {
        let deadline = now + quiet;
        let e = self.due.entry(key).or_insert(deadline);
        if deadline > *e {
            *e = deadline;
        }
    }
    pub fn take_due(&mut self, now: Instant) -> Vec<K> {
        let ready: Vec<K> = self
            .due
            .iter()
            .filter(|(_, d)| **d <= now)
            .map(|(k, _)| k.clone())
            .collect();
        for k in &ready {
            self.due.remove(k);
        }
        ready
    }
    pub fn next_deadline(&self) -> Option<Instant> {
        self.due.values().min().copied()
    }
    pub fn is_empty(&self) -> bool {
        self.due.is_empty()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restarts_and_fires_once() {
        let t0 = Instant::now();
        let ms = Duration::from_millis;
        let mut d = Debouncer::new();
        d.touch("a", t0, ms(2000));
        assert!(d.take_due(t0 + ms(1999)).is_empty());
        // an event at 1.5 s pushes the deadline to 3.5 s
        d.touch("a", t0 + ms(1500), ms(2000));
        assert!(d.take_due(t0 + ms(3000)).is_empty());
        assert_eq!(d.take_due(t0 + ms(3500)), vec!["a"]);
        assert!(d.take_due(t0 + ms(9000)).is_empty());
        assert!(d.is_empty());
    }

    #[test]
    fn longer_window_wins() {
        let t0 = Instant::now();
        let ms = Duration::from_millis;
        let mut d = Debouncer::new();
        d.touch("a", t0, ms(10_000));
        d.touch("a", t0 + ms(100), ms(2000));
        assert!(d.take_due(t0 + ms(5000)).is_empty());
        assert_eq!(d.next_deadline(), Some(t0 + ms(10_000)));
        assert_eq!(d.take_due(t0 + ms(10_000)).len(), 1);
    }
}

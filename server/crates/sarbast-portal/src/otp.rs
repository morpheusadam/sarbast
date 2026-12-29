//! The codes that prove a sign-up's mobile number. They are kept hashed, in memory: a restart
//! only forgets the codes still open and the day's counts.

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::{Duration, Instant};

use uuid::Uuid;

use crate::token;

/// How long a code works.
const LIFE: Duration = Duration::from_secs(10 * 60);
/// Wrong tries before a code stops working.
const TRIES: u8 = 5;
/// Seconds before the same number may get another.
const WAIT: u64 = 90;
/// Codes a day for one number, from one address and for one shop (each send costs the shop money).
const PER_NUMBER: usize = 5;
const PER_ADDRESS: usize = 10;
const PER_SHOP: usize = 200;
const DAY: Duration = Duration::from_secs(24 * 60 * 60);

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Issue {
    /// Send this code.
    Send(String),
    /// One went out a moment ago.
    Wait,
    /// Enough for today.
    Limit,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Check {
    Right,
    Wrong,
    /// Expired, used up or never sent: a new one is needed.
    Gone,
}

struct Code {
    hash: String,
    made: Instant,
    tries: u8,
}

#[derive(Default)]
struct Codes {
    open: HashMap<String, Code>,
    sent: HashMap<String, Vec<Instant>>,
}

impl Codes {
    fn issue(&mut self, shop: Uuid, mobile: &str, address: &str, now: Instant) -> Issue {
        let number = format!("{shop}:{mobile}");
        let today = |t: &Instant| now.duration_since(*t) < DAY;
        if self.sent.len() > 10_000 {
            self.sent.retain(|_, v| v.iter().any(today));
            self.open.retain(|_, c| now.duration_since(c.made) < LIFE);
        }
        if self
            .open
            .get(&number)
            .is_some_and(|c| now.duration_since(c.made).as_secs() < WAIT)
        {
            return Issue::Wait;
        }
        let counted = [
            (format!("n:{number}"), PER_NUMBER),
            (format!("a:{shop}:{address}"), PER_ADDRESS),
            (format!("s:{shop}"), PER_SHOP),
        ];
        for (key, max) in &counted {
            let hits = self.sent.entry(key.clone()).or_default();
            hits.retain(today);
            if hits.len() >= *max {
                return Issue::Limit;
            }
        }
        for (key, _) in counted {
            self.sent.entry(key).or_default().push(now);
        }
        // the first four bytes of a v4 uuid are random
        let [a, b, c, d, ..] = Uuid::new_v4().into_bytes();
        let code = format!("{:06}", u32::from_le_bytes([a, b, c, d]) % 1_000_000);
        let hash = token::hash(&format!("{number}:{code}"));
        self.open.insert(
            number,
            Code {
                hash,
                made: now,
                tries: 0,
            },
        );
        Issue::Send(code)
    }

    fn check(&mut self, shop: Uuid, mobile: &str, typed: &str, now: Instant) -> Check {
        let number = format!("{shop}:{mobile}");
        let Some(code) = self.open.get_mut(&number) else {
            return Check::Gone;
        };
        if now.duration_since(code.made) >= LIFE || code.tries >= TRIES {
            return Check::Gone;
        }
        if token::hash(&format!("{number}:{typed}")) == code.hash {
            self.open.remove(&number);
            return Check::Right;
        }
        code.tries += 1;
        if code.tries >= TRIES {
            Check::Gone
        } else {
            Check::Wrong
        }
    }
}

static CODES: LazyLock<Mutex<Codes>> = LazyLock::new(Mutex::default);

fn codes() -> std::sync::MutexGuard<'static, Codes> {
    CODES.lock().unwrap_or_else(PoisonError::into_inner)
}

pub(crate) fn issue(shop: Uuid, mobile: &str, address: &str) -> Issue {
    codes().issue(shop, mobile, address, Instant::now())
}

pub(crate) fn check(shop: Uuid, mobile: &str, typed: &str) -> Check {
    codes().check(shop, mobile, typed, Instant::now())
}

/// The code never left: the number may ask again at once.
pub(crate) fn forget(shop: Uuid, mobile: &str) {
    codes().open.remove(&format!("{shop}:{mobile}"));
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sent(c: &mut Codes, mobile: &str, address: &str, at: Instant) -> String {
        match c.issue(Uuid::nil(), mobile, address, at) {
            Issue::Send(code) => code,
            other => panic!("{other:?}"),
        }
    }

    fn other(code: &str) -> &'static str {
        if code == "000000" { "000001" } else { "000000" }
    }

    #[test]
    fn a_code_works_once_and_not_for_long() {
        let (mut c, shop, t) = (Codes::default(), Uuid::nil(), Instant::now());
        let code = sent(&mut c, "1", "a", t);
        assert_eq!(code.len(), 6);
        assert_eq!(c.check(shop, "1", other(&code), t), Check::Wrong);
        assert_eq!(c.check(shop, "2", &code, t), Check::Gone);
        assert_eq!(c.check(shop, "1", &code, t), Check::Right);
        assert_eq!(c.check(shop, "1", &code, t), Check::Gone);
        let code = sent(&mut c, "3", "a", t);
        assert_eq!(c.check(shop, "3", &code, t + LIFE), Check::Gone);
    }

    #[test]
    fn a_few_wrong_tries_end_it() {
        let (mut c, shop, t) = (Codes::default(), Uuid::nil(), Instant::now());
        let code = sent(&mut c, "1", "a", t);
        for _ in 1..TRIES {
            assert_eq!(c.check(shop, "1", other(&code), t), Check::Wrong);
        }
        assert_eq!(c.check(shop, "1", other(&code), t), Check::Gone);
        assert_eq!(c.check(shop, "1", &code, t), Check::Gone);
    }

    #[test]
    fn waiting_and_daily_limits() {
        let (mut c, shop, t) = (Codes::default(), Uuid::nil(), Instant::now());
        let step = Duration::from_secs(WAIT);
        sent(&mut c, "1", "a", t);
        assert_eq!(c.issue(shop, "1", "a", t), Issue::Wait);
        for i in 1..PER_NUMBER {
            sent(
                &mut c,
                "1",
                "a",
                t + step * u32::try_from(i).expect("small"),
            );
        }
        assert_eq!(c.issue(shop, "1", "b", t + step * 9), Issue::Limit);
        for i in PER_NUMBER..PER_ADDRESS {
            sent(&mut c, &format!("9{i}"), "a", t);
        }
        assert_eq!(c.issue(shop, "77", "a", t), Issue::Limit);
        // a day later all is forgotten
        sent(&mut c, "1", "a", t + DAY + step * 9);
    }
}

//! Exact rational arithmetic (i128) and digit-string parsing. No floating point is used for money.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rat {
    pub n: i128,
    pub d: i128,
}

fn gcd(a: i128, b: i128) -> i128 {
    let (mut a, mut b) = (a.abs(), b.abs());
    while b != 0 {
        let t = a % b;
        a = b;
        b = t;
    }
    a.max(1)
}

impl Rat {
    pub const ZERO: Rat = Rat { n: 0, d: 1 };

    pub fn int(n: i128) -> Rat {
        Rat { n, d: 1 }
    }

    pub fn new(n: i128, d: i128) -> Rat {
        let g = gcd(n, d);
        let s = if d < 0 { -1 } else { 1 };
        Rat {
            n: s * n / g,
            d: s * d / g,
        }
    }

    pub fn add(self, o: Rat) -> Rat {
        Rat::new(self.n * o.d + o.n * self.d, self.d * o.d)
    }

    pub fn mul(self, o: Rat) -> Rat {
        Rat::new(self.n * o.n, self.d * o.d)
    }

    pub fn mul_int(self, k: i128) -> Rat {
        Rat::new(self.n * k, self.d)
    }

    pub fn div_int(self, k: i128) -> Rat {
        Rat::new(self.n, self.d * k)
    }

    pub fn is_int(self) -> bool {
        self.d == 1
    }

    pub fn is_zero(self) -> bool {
        self.n == 0
    }

    /// Round half up to an integer (values here are never negative).
    pub fn round(self) -> i128 {
        (2 * self.n + self.d).div_euclid(2 * self.d)
    }

    /// Decimal text, up to 6 fraction digits, trailing zeros removed.
    pub fn to_dec(self) -> String {
        if self.d == 1 {
            return self.n.to_string();
        }
        let scaled = (self.n * 1_000_000 * 2 + self.d).div_euclid(2 * self.d);
        let (i, f) = (scaled / 1_000_000, scaled % 1_000_000);
        if f == 0 {
            return i.to_string();
        }
        let fs = format!("{f:06}");
        format!("{i}.{}", fs.trim_end_matches('0'))
    }
}

fn digits_value(s: &str) -> Option<i128> {
    if s.is_empty() || s.len() > 30 || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok()
}

/// Parse an ASCII digit string with optional separators. A comma followed by exactly three
/// digits (repeated) is a thousands separator, any other single comma is a decimal comma,
/// a single dot is a decimal point and repeated dots are thousands separators.
pub fn parse_digits(tok: &str) -> Option<Rat> {
    let b = tok.as_bytes();
    if b.is_empty() || !b[0].is_ascii_digit() || !b[b.len() - 1].is_ascii_digit() {
        return None;
    }
    if !tok
        .chars()
        .all(|c| c.is_ascii_digit() || c == ',' || c == '.')
    {
        return None;
    }
    let commas = tok.matches(',').count();
    let dots = tok.matches('.').count();
    let thousands = |sep: char, s: &str| -> Option<String> {
        let g: Vec<&str> = s.split(sep).collect();
        if g[0].len() <= 3 && g[1..].iter().all(|x| x.len() == 3) {
            Some(g.concat())
        } else {
            None
        }
    };
    let (int_s, frac_s): (String, String) = if commas > 0 && dots > 0 {
        if dots != 1 {
            return None;
        }
        let (l, r) = tok.split_once('.')?;
        (thousands(',', l)?, r.to_string())
    } else if commas > 0 {
        if let Some(t) = thousands(',', tok) {
            (t, String::new())
        } else if commas == 1 {
            let (l, r) = tok.split_once(',')?;
            (l.to_string(), r.to_string())
        } else {
            return None;
        }
    } else if dots > 1 {
        (thousands('.', tok)?, String::new())
    } else if dots == 1 {
        let (l, r) = tok.split_once('.')?;
        (l.to_string(), r.to_string())
    } else {
        (tok.to_string(), String::new())
    };
    if frac_s.len() > 9 {
        return None;
    }
    let i = digits_value(&int_s)?;
    if frac_s.is_empty() {
        return Some(Rat::int(i));
    }
    let f = digits_value(&frac_s)?;
    let den = 10i128.pow(frac_s.len() as u32);
    Some(Rat::new(i * den + f, den))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn digits() {
        assert_eq!(parse_digits("2,500"), Some(Rat::int(2500)));
        assert_eq!(parse_digits("1.2"), Some(Rat::new(6, 5)));
        assert_eq!(parse_digits("1.000.000"), Some(Rat::int(1_000_000)));
        assert_eq!(parse_digits("2,5"), Some(Rat::new(5, 2)));
        assert_eq!(parse_digits("1/2"), None);
        assert_eq!(Rat::new(5, 2).round(), 3);
        assert_eq!(Rat::new(3, 2).to_dec(), "1.5");
    }
}

//! Gregorian and Jalali (Solar Hijri) calendar conversion, integer only. The Jalali algorithm is
//! the 33-year-cycle method of jalaali-js, checked against `1405-07-14 = 2026-10-06`.

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Date {
    pub y: i32,
    pub m: u32,
    pub d: u32,
}

const BREAKS: [i64; 20] = [
    -61, 9, 38, 199, 426, 686, 756, 818, 1111, 1181, 1210, 1635, 2060, 2097, 2192, 2262, 2324,
    2394, 2456, 3178,
];

struct JalCal {
    leap: i64,
    gy: i64,
    march: i64,
}

fn jal_cal(jy: i64) -> Option<JalCal> {
    if !(BREAKS[0]..BREAKS[19]).contains(&jy) {
        return None;
    }
    let gy = jy + 621;
    let mut leap_j: i64 = -14;
    let mut jp = BREAKS[0];
    let mut jump = 0;
    for &jm in &BREAKS[1..] {
        jump = jm - jp;
        if jy < jm {
            break;
        }
        leap_j += (jump / 33) * 8 + (jump % 33) / 4;
        jp = jm;
    }
    let mut n = jy - jp;
    leap_j += (n / 33) * 8 + ((n % 33) + 3) / 4;
    if jump % 33 == 4 && jump - n == 4 {
        leap_j += 1;
    }
    let leap_g = gy / 4 - ((gy / 100 + 1) * 3) / 4 - 150;
    let march = 20 + leap_j - leap_g;
    if jump - n < 6 {
        n = n - jump + ((jump + 4) / 33) * 33;
    }
    let mut leap = ((n + 1) % 33 - 1) % 4;
    if leap == -1 {
        leap = 4;
    }
    Some(JalCal { leap, gy, march })
}

fn g2d(gy: i64, gm: i64, gd: i64) -> i64 {
    let mut d = ((gy + (gm - 8) / 6 + 100_100) * 1461) / 4 + (153 * ((gm + 9) % 12) + 2) / 5 + gd
        - 34_840_408;
    d = d - (((gy + 100_100 + (gm - 8) / 6) / 100) * 3) / 4 + 752;
    d
}

fn d2g(jdn: i64) -> (i64, i64, i64) {
    let mut j = 4 * jdn + 139_361_631;
    j += (((4 * jdn + 183_187_720) / 146_097) * 3) / 4 * 4 - 3908;
    let i = ((j % 1461) / 4) * 5 + 308;
    let gd = (i % 153) / 5 + 1;
    let gm = (i / 153) % 12 + 1;
    let gy = j / 1461 - 100_100 + (8 - gm) / 6;
    (gy, gm, gd)
}

fn j2d(jy: i64, jm: i64, jd: i64) -> Option<i64> {
    let r = jal_cal(jy)?;
    Some(g2d(r.gy, 3, r.march) + (jm - 1) * 31 - (jm / 7) * (jm - 7) + jd - 1)
}

fn d2j(jdn: i64) -> Option<(i64, i64, i64)> {
    let gy = d2g(jdn).0;
    let mut jy = gy - 621;
    let r = jal_cal(jy)?;
    let jdn1f = g2d(gy, 3, r.march);
    let mut k = jdn - jdn1f;
    if k >= 0 {
        if k <= 185 {
            return Some((jy, 1 + k / 31, k % 31 + 1));
        }
        k -= 186;
    } else {
        jy -= 1;
        k += 179;
        if r.leap == 1 {
            k += 1;
        }
    }
    Some((jy, 7 + k / 30, k % 30 + 1))
}

fn days_in_month(y: i32, m: u32) -> u32 {
    match m {
        1 | 3 | 5 | 7 | 8 | 10 | 12 => 31,
        4 | 6 | 9 | 11 => 30,
        2 if (y % 4 == 0 && y % 100 != 0) || y % 400 == 0 => 29,
        2 => 28,
        _ => 0,
    }
}

impl Date {
    /// A valid Gregorian date.
    pub fn new(y: i32, m: u32, d: u32) -> Option<Date> {
        if !(1..=9999).contains(&y) || !(1..=12).contains(&m) || d < 1 || d > days_in_month(y, m) {
            return None;
        }
        Some(Date { y, m, d })
    }

    /// A valid Jalali date converted to Gregorian.
    pub fn from_jalali(jy: i32, jm: u32, jd: u32) -> Option<Date> {
        if !(1..=12).contains(&jm) || jd < 1 || jd > 31 {
            return None;
        }
        let jdn = j2d(jy as i64, jm as i64, jd as i64)?;
        // reject 31 Esfand style overflow: the round trip must give the same Jalali date
        let back = d2j(jdn)?;
        if back != (jy as i64, jm as i64, jd as i64) {
            return None;
        }
        Date::from_jdn(jdn)
    }

    fn jdn(&self) -> i64 {
        g2d(self.y as i64, self.m as i64, self.d as i64)
    }

    fn from_jdn(jdn: i64) -> Option<Date> {
        let (y, m, d) = d2g(jdn);
        Date::new(y as i32, m as u32, d as u32)
    }

    pub fn jalali(&self) -> Option<(i32, u32, u32)> {
        let (y, m, d) = d2j(self.jdn())?;
        Some((y as i32, m as u32, d as u32))
    }

    pub fn add_days(&self, n: i64) -> Option<Date> {
        Date::from_jdn(self.jdn() + n)
    }

    /// Days since 1970-01-01 to a date.
    pub fn from_unix_days(days: i64) -> Option<Date> {
        Date::from_jdn(g2d(1970, 1, 1) + days)
    }

    pub fn iso(&self) -> String {
        format!("{:04}-{:02}-{:02}", self.y, self.m, self.d)
    }

    pub fn jalali_iso(&self) -> String {
        match self.jalali() {
            Some((y, m, d)) => format!("{y:04}-{m:02}-{d:02}"),
            None => String::new(),
        }
    }

    /// Parse `YYYY-MM-DD`.
    pub fn parse_iso(s: &str) -> Option<Date> {
        let mut it = s.split('-');
        let (y, m, d) = (it.next()?, it.next()?, it.next()?);
        if it.next().is_some() {
            return None;
        }
        Date::new(y.parse().ok()?, m.parse().ok()?, d.parse().ok()?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_conversions() {
        let d = Date::from_jalali(1405, 7, 14).unwrap();
        assert_eq!(d.iso(), "2026-10-06");
        let t = Date::new(2026, 12, 20).unwrap();
        assert_eq!(t.jalali(), Some((1405, 9, 29)));
        assert_eq!(Date::from_jalali(1405, 1, 1).unwrap().iso(), "2026-03-21");
        assert_eq!(Date::from_jalali(1403, 12, 30).unwrap().iso(), "2025-03-20");
        assert_eq!(Date::from_jalali(1404, 12, 30), None);
        assert_eq!(t.add_days(-1).unwrap().iso(), "2026-12-19");
        assert_eq!(Date::from_unix_days(0).unwrap().iso(), "1970-01-01");
    }
}

//! Solar Hijri (Jalali) calendar arithmetic, integer only. Shared by instalments and the reports
//! that bucket by Jalali month.

use time::{Date, Month};

/// Gregorian date to Jalali (year, month, day); integer arithmetic only.
pub fn to_jalali(d: Date) -> (i64, i64, i64) {
    const CUM: [i64; 12] = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
    let (gy, gm, gd) = (
        i64::from(d.year()),
        i64::from(u8::from(d.month())),
        i64::from(d.day()),
    );
    let gy2 = if gm > 2 { gy + 1 } else { gy };
    let mut days = 355_666 + 365 * gy + (gy2 + 3) / 4 - (gy2 + 99) / 100
        + (gy2 + 399) / 400
        + gd
        + CUM[usize::try_from(gm - 1).unwrap_or(0)];
    let mut jy = -1595 + 33 * (days / 12_053);
    days %= 12_053;
    jy += 4 * (days / 1461);
    days %= 1461;
    if days > 365 {
        jy += (days - 1) / 365;
        days = (days - 1) % 365;
    }
    if days < 186 {
        (jy, 1 + days / 31, 1 + days % 31)
    } else {
        (jy, 7 + (days - 186) / 30, 1 + (days - 186) % 30)
    }
}

/// Jalali (year, month, day) to a Gregorian date.
pub fn from_jalali(jy: i64, jm: i64, jd: i64) -> Option<Date> {
    let jy = jy + 1595;
    let mut days = -355_668
        + 365 * jy
        + (jy / 33) * 8
        + ((jy % 33) + 3) / 4
        + jd
        + if jm < 7 {
            (jm - 1) * 31
        } else {
            (jm - 7) * 30 + 186
        };
    let mut gy = 400 * (days / 146_097);
    days %= 146_097;
    if days > 36_524 {
        days -= 1;
        gy += 100 * (days / 36_524);
        days %= 36_524;
        if days >= 365 {
            days += 1;
        }
    }
    gy += 4 * (days / 1461);
    days %= 1461;
    if days > 365 {
        gy += (days - 1) / 365;
        days = (days - 1) % 365;
    }
    let mut gd = days + 1;
    let leap = (gy % 4 == 0 && gy % 100 != 0) || gy % 400 == 0;
    let lens = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    let mut gm = 0usize;
    while gm < 12 && gd > lens[gm] {
        gd -= lens[gm];
        gm += 1;
    }
    let month = Month::try_from(u8::try_from(gm + 1).ok()?).ok()?;
    Date::from_calendar_date(i32::try_from(gy).ok()?, month, u8::try_from(gd).ok()?).ok()
}

/// First day (Gregorian date) of the Jalali month that holds `d`.
pub fn jalali_month_start(d: Date) -> Date {
    let (y, m, _) = to_jalali(d);
    from_jalali(y, m, 1).unwrap_or(d)
}

/// First day of the Jalali month `n` months after the month of `d` (negative goes back).
pub fn add_jalali_months(d: Date, n: i64) -> Date {
    let (y, m, _) = to_jalali(d);
    let idx = y * 12 + (m - 1) + n;
    from_jalali(idx.div_euclid(12), idx.rem_euclid(12) + 1, 1).unwrap_or(d)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn d(y: i32, m: u8, day: u8) -> Date {
        Date::from_calendar_date(y, Month::try_from(m).unwrap(), day).unwrap()
    }

    #[test]
    fn dey_activity_falls_in_one_month() {
        // 1405 Dey starts 2026-12-22 and runs to 2027-01-20
        assert_eq!(jalali_month_start(d(2027, 1, 5)), d(2026, 12, 22));
        assert_eq!(jalali_month_start(d(2026, 12, 22)), d(2026, 12, 22));
        assert_eq!(jalali_month_start(d(2026, 12, 21)), d(2026, 11, 22));
    }

    #[test]
    fn jalali_months_step_across_the_year() {
        let esfand = from_jalali(1404, 12, 5).unwrap();
        assert_eq!(to_jalali(add_jalali_months(esfand, 1)), (1405, 1, 1));
        assert_eq!(to_jalali(add_jalali_months(esfand, -11)), (1404, 1, 1));
    }
}

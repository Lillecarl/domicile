//! When a certificate is good from and until, read from its DER: the two
//! dates in RFC 5280's `TBSCertificate`, and nothing else of it.

const SEQUENCE: u8 = 0x30;
/// `[0]`, which holds the certificate's version when it isn't the first.
const VERSION: u8 = 0xa0;
const UTC_TIME: u8 = 0x17;
const GENERALIZED_TIME: u8 = 0x18;

/// When the certificate `der` is good from and until, in milliseconds since
/// the epoch, if it is readable and neither is before the epoch.
pub fn validity(der: &[u8]) -> Option<(u64, u64)> {
    let (certificate, _) = sequence(der)?;
    let (mut fields, _) = sequence(certificate)?;
    if fields.first() == Some(&VERSION) {
        (_, _, fields) = element(fields)?;
    }
    // The serial number, the signature's algorithm and the issuer.
    for _ in 0..3 {
        (_, _, fields) = element(fields)?;
    }
    let (dates, _) = sequence(fields)?;
    let (from, dates) = time(dates)?;
    let (until, _) = time(dates)?;
    Some((from, until))
}

/// The sequence `der` starts with, and what follows it.
fn sequence(der: &[u8]) -> Option<(&[u8], &[u8])> {
    let (tag, contents, rest) = element(der)?;
    (tag == SEQUENCE).then_some((contents, rest))
}

/// The tag and contents of the element `der` starts with, and what follows it.
fn element(der: &[u8]) -> Option<(u8, &[u8], &[u8])> {
    let (&tag, rest) = der.split_first()?;
    let (&first, rest) = rest.split_first()?;
    let (length, rest) = match first {
        0..=0x7f => (usize::from(first), rest),
        // The length's own length, then the length.
        0x81..=0x84 => {
            let (length, rest) = rest.split_at_checked(usize::from(first & 0x7f))?;
            let length = length
                .iter()
                .fold(0, |sum, &byte| sum << 8 | usize::from(byte));
            (length, rest)
        }
        _ => return None,
    };
    let (contents, rest) = rest.split_at_checked(length)?;
    Some((tag, contents, rest))
}

/// The time `der` starts with, in milliseconds since the epoch, and what
/// follows it.
fn time(der: &[u8]) -> Option<(u64, &[u8])> {
    let (tag, contents, rest) = element(der)?;
    let digits = contents.strip_suffix(b"Z")?;
    let (year, digits) = match tag {
        // Two digits, for 1950 to 2049.
        UTC_TIME => {
            let (year, digits) = number(digits, 2)?;
            (if year < 50 { 2000 + year } else { 1900 + year }, digits)
        }
        GENERALIZED_TIME => number(digits, 4)?,
        _ => return None,
    };
    let (month, digits) = number(digits, 2)?;
    let (day, digits) = number(digits, 2)?;
    let (hour, digits) = number(digits, 2)?;
    let (minute, digits) = number(digits, 2)?;
    let (second, digits) = number(digits, 2)?;
    if !digits.is_empty() || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let seconds = days(year, month, day)? * 86_400 + hour * 3600 + minute * 60 + second;
    Some((seconds * 1000, rest))
}

/// The number `digits` starts with, `length` digits long, and the rest.
fn number(digits: &[u8], length: usize) -> Option<(u64, &[u8])> {
    let (number, rest) = digits.split_at_checked(length)?;
    let number = number.iter().try_fold(0, |sum, digit| {
        digit
            .is_ascii_digit()
            .then(|| sum * 10 + u64::from(digit - b'0'))
    })?;
    Some((number, rest))
}

/// Days from the epoch to a date, unless it is before the epoch.
fn days(year: u64, month: u64, day: u64) -> Option<u64> {
    // Years start in March, so a leap day is the last of its year.
    let year = if month > 2 {
        year
    } else {
        year.checked_sub(1)?
    };
    let month = (month + 9) % 12;
    let leap_days = year / 4 - year / 100 + year / 400;
    let since_year_zero = year * 365 + leap_days + (month * 153 + 2) / 5 + day - 1;
    /// From March 1 of the year 0.
    const EPOCH: u64 = 719_468;
    since_year_zero.checked_sub(EPOCH)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn certificate(from: (i32, u8, u8), until: (i32, u8, u8)) -> Vec<u8> {
        let key = rcgen::KeyPair::generate().unwrap();
        let mut params = rcgen::CertificateParams::new(vec!["desk.example".into()]).unwrap();
        params.not_before = rcgen::date_time_ymd(from.0, from.1, from.2);
        params.not_after = rcgen::date_time_ymd(until.0, until.1, until.2);
        params.self_signed(&key).unwrap().der().to_vec()
    }

    #[test]
    fn reads_both_dates_in_either_form() {
        for (from, until, good) in [
            ((1970, 1, 1), (2028, 2, 29), (0, 1_835_395_200_000)),
            // The second is past 2049, so it has a four-digit year.
            (
                (2028, 3, 1),
                (2100, 3, 1),
                (1_835_481_600_000, 4_107_542_400_000),
            ),
        ] {
            assert_eq!(validity(&certificate(from, until)), Some(good));
        }
    }

    #[test]
    fn reads_the_time_of_day() {
        let (time, rest) = time(b"\x17\x0d260203040506Zrest").unwrap();
        assert_eq!((time, rest), (1_770_091_506_000, &b"rest"[..]));
    }

    #[test]
    fn a_certificate_cut_short_has_no_dates() {
        let whole = certificate((2026, 1, 1), (2026, 4, 1));
        for length in 0..whole.len() {
            assert_eq!(validity(&whole[..length]), None);
        }
    }

    #[test]
    fn a_time_that_is_none_is_refused() {
        for bad in [
            &b"\x17\x0d261303040506Z"[..],
            b"\x17\x0d260200040506Z",
            b"\x17\x0d26020304050xZ",
            b"\x17\x0c260203040506",
            b"\x17\x0d690203040506Z",
            b"\x04\x0d260203040506Z",
        ] {
            assert_eq!(time(bad), None);
        }
    }
}

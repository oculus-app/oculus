//! Lecture times as a person writes them: `24:05`, `1:02:10`, or seconds.

/// Whole seconds as the player's clock: `mm:ss` under an hour (`24:05`,
/// `00:42`), `h:mm:ss` from one.
pub fn clock(secs: u32) -> String {
    let (h, m, s) = (secs / 3600, secs % 3600 / 60, secs % 60);
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m:02}:{s:02}")
    }
}

/// Seconds from `90`, `90.5`, `24:05` or `1:02:10`. Every part after the
/// first is under 60; only the last may have a fraction.
pub fn parse_clock(text: &str) -> Result<f64, String> {
    let bad =
        || format!("{text:?} is not a time — give seconds (1445) or a clock (24:05, 1:02:10)");
    let parts: Vec<&str> = text.trim().split(':').collect();
    if parts.len() > 3 || parts.iter().any(|p| p.is_empty()) {
        return Err(bad());
    }
    let last = parts.len() - 1;
    let mut secs = 0.0;
    for (i, part) in parts.iter().enumerate() {
        let digits = |s: &str| s.chars().all(|c| c.is_ascii_digit());
        let ok = if i == last {
            match part.split_once('.') {
                Some((whole, frac)) => {
                    !whole.is_empty() && !frac.is_empty() && digits(whole) && digits(frac)
                }
                None => digits(part),
            }
        } else {
            digits(part)
        };
        let value: f64 = part.parse().ok().filter(|_| ok).ok_or_else(bad)?;
        if i > 0 && value >= 60.0 {
            return Err(bad());
        }
        secs = secs * 60.0 + value;
    }
    Ok(secs)
}

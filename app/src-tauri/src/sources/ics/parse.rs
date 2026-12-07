//! Pure RFC 5545 parsing via `icalendar::parser`: extracts `X-WR-CALNAME`,
//! `VTIMEZONE`s and `VEVENT`s while keeping multi-valued properties (`EXDATE`,
//! `RDATE`, `RRULE`) and raw parameters (`TZID`, `VALUE=DATE`) intact.

use chrono::{Duration, NaiveDate, NaiveDateTime};
use icalendar::parser::{read_calendar, unfold, Component, Property};

use super::tz::{clean_tzid, parse_naive_datetime, parse_vtimezone, ZoneMap};

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TimeSpec {
    Utc,
    Floating,
    Tzid(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IcsTime {
    Date(NaiveDate),
    DateTime {
        naive: NaiveDateTime,
        spec: TimeSpec,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct IcsDuration {
    pub days: i64,
    pub seconds: i64,
}

impl IcsDuration {
    pub fn as_chrono(self) -> Duration {
        Duration::days(self.days) + Duration::seconds(self.seconds)
    }

    pub fn whole_days_min_one(self) -> i64 {
        let total = self.days + (self.seconds / 86_400);
        total.max(1)
    }
}

#[derive(Debug, Clone)]
pub struct RawEvent {
    pub uid: String,
    pub summary: String,
    pub location: Option<String>,
    pub description: Option<String>,
    pub url: Option<String>,
    pub cancelled: bool,
    pub dtstart: IcsTime,
    pub dtend: Option<IcsTime>,
    pub duration: Option<IcsDuration>,
    pub rrules: Vec<String>,
    pub rdates: Vec<IcsTime>,
    pub exdates: Vec<IcsTime>,
    pub recurrence_id: Option<IcsTime>,
}

#[derive(Debug)]
pub struct RawCalendar {
    pub name: Option<String>,
    pub zones: ZoneMap,
    pub events: Vec<RawEvent>,
}

/// Parses raw `.ics` bytes into calendar metadata, time zones and `VEVENT`s.
pub fn parse_raw(bytes: &[u8]) -> Result<RawCalendar, String> {
    let text = std::str::from_utf8(bytes)
        .map_err(|_| "that address didn't return a UTF-8 iCalendar (.ics) file".to_string())?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
    if !contains_vcalendar(text) {
        return Err("that address didn't return an iCalendar (.ics) file".to_string());
    }

    let unfolded = unfold(text);
    let cal = read_calendar(&unfolded)
        .map_err(|_| "that address didn't return a valid iCalendar (.ics) file".to_string())?;

    let mut name = None;
    for prop in &cal.properties {
        if prop.name.as_str().eq_ignore_ascii_case("X-WR-CALNAME") {
            let cleaned = unescape_text(prop.val.as_str()).trim().to_string();
            if !cleaned.is_empty() {
                name = Some(cleaned);
            }
        }
    }

    let mut zones = ZoneMap::default();
    let mut events = Vec::new();
    for comp in &cal.components {
        if comp.name.as_str().eq_ignore_ascii_case("VTIMEZONE") {
            if let Some(tz) = parse_vtimezone(comp) {
                zones.insert(tz);
            }
        } else if comp.name.as_str().eq_ignore_ascii_case("VEVENT") {
            if let Some(ev) = parse_vevent(comp) {
                events.push(ev);
            }
        }
    }

    Ok(RawCalendar {
        name,
        zones,
        events,
    })
}

fn contains_vcalendar(text: &str) -> bool {
    text.lines()
        .any(|line| line.trim().eq_ignore_ascii_case("BEGIN:VCALENDAR"))
}

fn parse_vevent(comp: &Component<'_>) -> Option<RawEvent> {
    let mut uid = None;
    let mut start_text = String::new();
    let mut summary = None;
    let mut location = None;
    let mut description = None;
    let mut url = None;
    let mut cancelled = false;
    let mut dtstart = None;
    let mut dtend = None;
    let mut duration = None;
    let mut rrules = Vec::new();
    let mut rdates = Vec::new();
    let mut exdates = Vec::new();
    let mut recurrence_id = None;

    for prop in &comp.properties {
        let pname = prop.name.as_str();
        let pval = prop.val.as_str();
        if pname.eq_ignore_ascii_case("UID") {
            let v = pval.trim();
            if !v.is_empty() {
                uid = Some(v.to_string());
            }
        } else if pname.eq_ignore_ascii_case("SUMMARY") {
            summary = Some(unescape_text(pval).trim().to_string());
        } else if pname.eq_ignore_ascii_case("LOCATION") {
            let v = unescape_text(pval).trim().to_string();
            if !v.is_empty() {
                location = Some(v);
            }
        } else if pname.eq_ignore_ascii_case("DESCRIPTION") {
            let v = unescape_text(pval).trim().to_string();
            if !v.is_empty() {
                description = Some(v);
            }
        } else if pname.eq_ignore_ascii_case("URL") {
            let v = pval.trim().to_string();
            if !v.is_empty() {
                url = Some(v);
            }
        } else if pname.eq_ignore_ascii_case("STATUS") {
            cancelled = pval.trim().eq_ignore_ascii_case("CANCELLED");
        } else if pname.eq_ignore_ascii_case("DTSTART") {
            dtstart = parse_ics_time(pval, prop);
            start_text = format!("{};{}", param(prop, "TZID").unwrap_or(""), pval.trim());
        } else if pname.eq_ignore_ascii_case("DTEND") {
            dtend = parse_ics_time(pval, prop);
        } else if pname.eq_ignore_ascii_case("DURATION") {
            duration = parse_duration(pval);
        } else if pname.eq_ignore_ascii_case("RRULE") {
            let v = pval.trim();
            if !v.is_empty() {
                rrules.push(v.to_string());
            }
        } else if pname.eq_ignore_ascii_case("RDATE") {
            for item in pval.split(',') {
                if let Some(t) = parse_ics_time(item, prop) {
                    rdates.push(t);
                }
            }
        } else if pname.eq_ignore_ascii_case("EXDATE") {
            for item in pval.split(',') {
                if let Some(t) = parse_ics_time(item, prop) {
                    exdates.push(t);
                }
            }
        } else if pname.eq_ignore_ascii_case("RECURRENCE-ID") {
            recurrence_id = parse_ics_time(pval, prop);
        }
    }

    let dtstart = dtstart?;
    let summary = summary
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "(No title)".into());
    // What the event says, not where it sits, so reordering the feed keeps
    // its occurrence ids (each is a hash of this and the start).
    let uid = uid.unwrap_or_else(|| format!("nouid\0{summary}\0{start_text}"));

    Some(RawEvent {
        uid,
        summary,
        location,
        description,
        url,
        cancelled,
        dtstart,
        dtend,
        duration,
        rrules,
        rdates,
        exdates,
        recurrence_id,
    })
}

fn param<'a>(prop: &'a Property<'a>, key: &str) -> Option<&'a str> {
    prop.params
        .iter()
        .find(|p| p.key.as_str().eq_ignore_ascii_case(key))
        .and_then(|p| p.val.as_ref().map(|v| v.as_str()))
}

fn parse_ics_time(raw: &str, prop: &Property<'_>) -> Option<IcsTime> {
    let val = raw.trim();
    if val.is_empty() {
        return None;
    }
    let is_date_param = param(prop, "VALUE").is_some_and(|v| v.eq_ignore_ascii_case("DATE"));
    if is_date_param || (val.len() == 8 && val.bytes().all(|b| b.is_ascii_digit())) {
        let date = NaiveDate::parse_from_str(val, "%Y%m%d").ok()?;
        return Some(IcsTime::Date(date));
    }

    let naive = parse_naive_datetime(val)?;
    let spec = if val.ends_with('Z') || val.ends_with('z') {
        TimeSpec::Utc
    } else if let Some(tzid) = param(prop, "TZID") {
        let cleaned = clean_tzid(tzid);
        if cleaned.is_empty() {
            TimeSpec::Floating
        } else {
            TimeSpec::Tzid(cleaned.to_string())
        }
    } else {
        TimeSpec::Floating
    };
    Some(IcsTime::DateTime { naive, spec })
}

/// Unescapes RFC 5545 TEXT escapes (`\\`, `\,`, `\;`, `\n`, `\N`) in one pass.
pub fn unescape_text(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n' | 'N') => out.push('\n'),
                Some(',') => out.push(','),
                Some(';') => out.push(';'),
                Some('\\') => out.push('\\'),
                Some(other) => {
                    out.push('\\');
                    out.push(other);
                }
                None => out.push('\\'),
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Parses an RFC 5545 `DURATION` (`[+-]P[nW][nD][T[nH][nM][nS]]`).
pub fn parse_duration(raw: &str) -> Option<IcsDuration> {
    let s = raw.trim();
    let (sign, rest) = if let Some(r) = s.strip_prefix('-') {
        (-1i64, r)
    } else if let Some(r) = s.strip_prefix('+') {
        (1i64, r)
    } else {
        (1i64, s)
    };
    let rest = rest.strip_prefix('P').or_else(|| rest.strip_prefix('p'))?;
    if rest.is_empty() {
        return None;
    }

    let mut days = 0i64;
    let mut seconds = 0i64;
    let mut in_time = false;
    let mut num = String::new();
    let mut saw_part = false;

    for ch in rest.chars() {
        if ch.is_ascii_digit() {
            num.push(ch);
            continue;
        }
        if ch == 'T' || ch == 't' {
            if !num.is_empty() {
                return None;
            }
            in_time = true;
            continue;
        }
        let n: i64 = num.parse().ok()?;
        num.clear();
        saw_part = true;
        match (in_time, ch.to_ascii_uppercase()) {
            (false, 'W') => days = days.checked_add(n.checked_mul(7)?)?,
            (false, 'D') => days = days.checked_add(n)?,
            (true, 'H') => seconds = seconds.checked_add(n.checked_mul(3600)?)?,
            (true, 'M') => seconds = seconds.checked_add(n.checked_mul(60)?)?,
            (true, 'S') => seconds = seconds.checked_add(n)?,
            _ => return None,
        }
    }

    if !num.is_empty() || !saw_part {
        return None;
    }
    Some(IcsDuration {
        days: days * sign,
        seconds: seconds * sign,
    })
}

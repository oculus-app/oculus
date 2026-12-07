//! Time zone resolution for iCalendar (`TZID` → IANA `chrono_tz::Tz`, embedded
//! `VTIMEZONE` rules, Windows zone fallback, or local time for floating values).

use std::collections::HashMap;
use std::str::FromStr;

use chrono::{
    DateTime, Datelike, Duration, FixedOffset, Local, LocalResult, NaiveDate, NaiveDateTime,
    NaiveTime, TimeZone, Utc,
};
use chrono_tz::Tz;
use icalendar::parser::Component;
use rrule::{RRule, RRuleSet, Unvalidated};

/// How floating and all-day times map to local time. Tests pin an explicit
/// `Tz` so results never depend on the runner's system time zone.
#[derive(Debug, Clone, Copy)]
pub enum LocalZone {
    System,
    Fixed(Tz),
}

impl LocalZone {
    /// Local midnight of `date`, returned as a UTC instant.
    pub fn midnight_utc(self, date: NaiveDate) -> DateTime<Utc> {
        let naive = date.and_time(NaiveTime::MIN);
        self.naive_to_utc(naive)
    }

    /// Interprets a floating wall-clock `naive` in this local time zone.
    pub fn naive_to_utc(self, naive: NaiveDateTime) -> DateTime<Utc> {
        match self {
            LocalZone::System => resolve_local_result(&Local, naive),
            LocalZone::Fixed(tz) => resolve_local_result(&tz, naive),
        }
    }

    /// The wall clock this local time zone shows at a UTC instant.
    pub fn wall_of(self, utc: DateTime<Utc>) -> NaiveDateTime {
        match self {
            LocalZone::System => utc.with_timezone(&Local).naive_local(),
            LocalZone::Fixed(tz) => utc.with_timezone(&tz).naive_local(),
        }
    }

    /// Converts a UTC instant to its civil date in this local time zone.
    pub fn date_of(self, utc: DateTime<Utc>) -> NaiveDate {
        match self {
            LocalZone::System => utc.with_timezone(&Local).date_naive(),
            LocalZone::Fixed(tz) => utc.with_timezone(&tz).date_naive(),
        }
    }
}

fn resolve_local_result<Z: TimeZone>(tz: &Z, naive: NaiveDateTime) -> DateTime<Utc> {
    match tz.from_local_datetime(&naive) {
        LocalResult::Single(dt) => dt.with_timezone(&Utc),
        LocalResult::Ambiguous(earliest, _) => earliest.with_timezone(&Utc),
        LocalResult::None => {
            // Spring-forward gap: advance by 1 hour into valid wall-clock time.
            let shifted = naive + Duration::hours(1);
            match tz.from_local_datetime(&shifted) {
                LocalResult::Single(dt) => dt.with_timezone(&Utc),
                LocalResult::Ambiguous(earliest, _) => earliest.with_timezone(&Utc),
                LocalResult::None => Utc.from_utc_datetime(&naive),
            }
        }
    }
}

/// One `STANDARD` or `DAYLIGHT` subcomponent of an embedded `VTIMEZONE`.
#[derive(Debug, Clone)]
pub struct Observance {
    pub dtstart: NaiveDateTime,
    pub offset_from: i32,
    pub offset_to: i32,
    pub rrule: Option<String>,
    pub rdates: Vec<NaiveDateTime>,
}

/// An embedded `VTIMEZONE` component.
#[derive(Debug, Clone)]
pub struct VTimezone {
    pub tzid: String,
    pub observances: Vec<Observance>,
}

/// Resolved time zone for a `TZID` parameter.
#[derive(Debug, Clone)]
pub enum ResolvedZone<'a> {
    Iana(Tz),
    Embedded(&'a VTimezone),
    Local,
}

/// Map of embedded `VTIMEZONE` components parsed from a `VCALENDAR`.
#[derive(Debug, Default)]
pub struct ZoneMap {
    embedded: HashMap<String, VTimezone>,
}

impl ZoneMap {
    pub fn insert(&mut self, tz: VTimezone) {
        self.embedded.insert(tz.tzid.to_lowercase(), tz);
    }

    /// Resolves a `TZID` parameter: IANA name first, then embedded `VTIMEZONE`,
    /// then common Windows names (Outlook), then local time.
    pub fn resolve(&self, raw_tzid: &str) -> ResolvedZone<'_> {
        let cleaned = clean_tzid(raw_tzid);
        if let Some(iana) = parse_iana(cleaned) {
            return ResolvedZone::Iana(iana);
        }
        if let Some(vtz) = self.embedded.get(&cleaned.to_lowercase()) {
            return ResolvedZone::Embedded(vtz);
        }
        if let Some(iana) = windows_to_iana(cleaned) {
            return ResolvedZone::Iana(iana);
        }
        ResolvedZone::Local
    }
}

impl VTimezone {
    /// Converts a wall-clock `naive` timestamp in this `VTIMEZONE` to UTC by
    /// finding the latest `STANDARD`/`DAYLIGHT` observance active at `naive`.
    pub fn naive_to_utc(&self, naive: NaiveDateTime) -> DateTime<Utc> {
        let mut best: Option<(NaiveDateTime, i32)> = None;
        let bound = naive + Duration::days(2);

        for obs in &self.observances {
            let mut consider = |transition: NaiveDateTime| {
                if transition <= naive && best.is_none_or(|(prev, _)| transition > prev) {
                    best = Some((transition, obs.offset_to));
                }
            };

            consider(obs.dtstart);
            for &rd in &obs.rdates {
                consider(rd);
            }
            if let Some(rule_str) = &obs.rrule {
                for tr in expand_observance_rrule(obs.dtstart, rule_str, bound) {
                    consider(tr);
                }
            }
        }

        let offset_secs = best
            .map(|(_, off)| off)
            .or_else(|| self.observances.first().map(|o| o.offset_from))
            .unwrap_or(0);
        match FixedOffset::east_opt(offset_secs) {
            Some(off) => off
                .from_local_datetime(&naive)
                .earliest()
                .map(|dt| dt.with_timezone(&Utc))
                .unwrap_or_else(|| Utc.from_utc_datetime(&naive)),
            None => Utc.from_utc_datetime(&naive),
        }
    }
}

impl VTimezone {
    /// The wall clock this zone shows at a UTC instant: the offset is read
    /// at the UTC time, then again at the wall clock it gives, which settles
    /// an instant within an offset of a transition.
    pub fn utc_to_naive(&self, utc: DateTime<Utc>) -> NaiveDateTime {
        let at = utc.naive_utc();
        let offset = |wall: NaiveDateTime| wall - self.naive_to_utc(wall).naive_utc();
        at + offset(at + offset(at))
    }
}

/// Expands an observance's `RRULE` in wall-clock time up to `bound`.
fn expand_observance_rrule(
    dtstart: NaiveDateTime,
    rule_str: &str,
    bound: NaiveDateTime,
) -> Vec<NaiveDateTime> {
    if dtstart > bound {
        return Vec::new();
    }
    // Outlook VTIMEZONEs start at 1601-01-01; fast-forward simple yearly rules
    // without COUNT so evaluating transitions takes a handful of steps.
    let upper = rule_str.to_ascii_uppercase();
    let effective_start = if upper.contains("FREQ=YEARLY")
        && !upper.contains("COUNT=")
        && !upper.contains("INTERVAL=")
        && dtstart.year() < bound.year() - 2
    {
        NaiveDate::from_ymd_opt(bound.year() - 2, dtstart.month(), dtstart.day())
            .map(|d| d.and_time(dtstart.time()))
            .unwrap_or(dtstart)
    } else {
        dtstart
    };

    let start_utc = rrule::Tz::UTC.from_utc_datetime(&effective_start);
    let end_utc = rrule::Tz::UTC.from_utc_datetime(&bound);
    let Ok(unvalidated) = RRule::<Unvalidated>::from_str(rule_str) else {
        return Vec::new();
    };
    let Ok(validated) = unvalidated.validate(start_utc) else {
        return Vec::new();
    };
    let set = RRuleSet::new(start_utc).rrule(validated).before(end_utc);
    set.all(2048)
        .dates
        .into_iter()
        .map(|dt| dt.naive_utc())
        .collect()
}

/// Parses a `VTIMEZONE` component from `icalendar::parser`.
pub fn parse_vtimezone(comp: &Component<'_>) -> Option<VTimezone> {
    let tzid = comp
        .properties
        .iter()
        .find(|p| p.name.as_str().eq_ignore_ascii_case("TZID"))
        .map(|p| clean_tzid(p.val.as_str()).to_string())?;
    if tzid.is_empty() {
        return None;
    }

    let mut observances = Vec::new();
    for sub in &comp.components {
        if !sub.name.as_str().eq_ignore_ascii_case("STANDARD")
            && !sub.name.as_str().eq_ignore_ascii_case("DAYLIGHT")
        {
            continue;
        }
        let mut dtstart = None;
        let mut offset_from = None;
        let mut offset_to = None;
        let mut rrule = None;
        let mut rdates = Vec::new();

        for prop in &sub.properties {
            let pname = prop.name.as_str();
            let pval = prop.val.as_str();
            if pname.eq_ignore_ascii_case("DTSTART") {
                dtstart = parse_naive_datetime(pval);
            } else if pname.eq_ignore_ascii_case("TZOFFSETFROM") {
                offset_from = parse_utc_offset(pval);
            } else if pname.eq_ignore_ascii_case("TZOFFSETTO") {
                offset_to = parse_utc_offset(pval);
            } else if pname.eq_ignore_ascii_case("RRULE") {
                rrule = Some(pval.trim().to_string());
            } else if pname.eq_ignore_ascii_case("RDATE") {
                for item in pval.split(',') {
                    if let Some(dt) = parse_naive_datetime(item) {
                        rdates.push(dt);
                    }
                }
            }
        }

        if let (Some(dtstart), Some(offset_to)) = (dtstart, offset_to) {
            observances.push(Observance {
                dtstart,
                offset_from: offset_from.unwrap_or(offset_to),
                offset_to,
                rrule,
                rdates,
            });
        }
    }

    if observances.is_empty() {
        return None;
    }
    Some(VTimezone { tzid, observances })
}

/// Parses `YYYYMMDDTHHMMSS` (with optional trailing `Z`) into a `NaiveDateTime`.
pub fn parse_naive_datetime(raw: &str) -> Option<NaiveDateTime> {
    let s = raw.trim().trim_end_matches(['Z', 'z']);
    NaiveDateTime::parse_from_str(s, "%Y%m%dT%H%M%S").ok()
}

/// Parses an RFC 5545 UTC offset (`±HHMM` or `±HHMMSS`) into signed seconds.
pub fn parse_utc_offset(raw: &str) -> Option<i32> {
    let s = raw.trim();
    let (sign, rest) = if let Some(r) = s.strip_prefix('+') {
        (1, r)
    } else {
        (-1, s.strip_prefix('-')?)
    };
    // ASCII digits only, so the byte slices below can't split a character.
    if (rest.len() != 4 && rest.len() != 6) || !rest.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let hours: i32 = rest[0..2].parse().ok()?;
    let mins: i32 = rest[2..4].parse().ok()?;
    let secs: i32 = if rest.len() == 6 {
        rest[4..6].parse().ok()?
    } else {
        0
    };
    if hours > 23 || mins > 59 || secs > 59 {
        return None;
    }
    Some(sign * (hours * 3600 + mins * 60 + secs))
}

pub fn clean_tzid(raw: &str) -> &str {
    raw.trim().trim_matches('"').trim_start_matches('/')
}

fn parse_iana(name: &str) -> Option<Tz> {
    if name.eq_ignore_ascii_case("UTC") || name.eq_ignore_ascii_case("GMT") {
        return Some(Tz::UTC);
    }
    Tz::from_str(name).ok()
}

/// Common Windows time zone names used by Outlook/Exchange exports.
fn windows_to_iana(name: &str) -> Option<Tz> {
    let iana = match name {
        "AUS Eastern Standard Time" => "Australia/Sydney",
        "E. Australia Standard Time" => "Australia/Brisbane",
        "Cen. Australia Standard Time" => "Australia/Adelaide",
        "AUS Central Standard Time" => "Australia/Darwin",
        "W. Australia Standard Time" => "Australia/Perth",
        "Tasmania Standard Time" => "Australia/Hobart",
        "New Zealand Standard Time" => "Pacific/Auckland",
        "Eastern Standard Time" => "America/New_York",
        "Central Standard Time" => "America/Chicago",
        "Mountain Standard Time" => "America/Denver",
        "Pacific Standard Time" => "America/Los_Angeles",
        "US Mountain Standard Time" => "America/Phoenix",
        "Alaskan Standard Time" => "America/Anchorage",
        "Hawaiian Standard Time" => "Pacific/Honolulu",
        "GMT Standard Time" => "Europe/London",
        "W. Europe Standard Time" => "Europe/Berlin",
        "Romance Standard Time" => "Europe/Paris",
        "Central Europe Standard Time" => "Europe/Budapest",
        "E. Europe Standard Time" => "Europe/Bucharest",
        "Singapore Standard Time" => "Asia/Singapore",
        "China Standard Time" => "Asia/Shanghai",
        "Tokyo Standard Time" => "Asia/Tokyo",
        "Korea Standard Time" => "Asia/Seoul",
        "India Standard Time" => "Asia/Kolkata",
        "SE Asia Standard Time" => "Asia/Bangkok",
        "Arabian Standard Time" => "Asia/Dubai",
        "UTC" => "UTC",
        _ => return None,
    };
    Tz::from_str(iana).ok()
}

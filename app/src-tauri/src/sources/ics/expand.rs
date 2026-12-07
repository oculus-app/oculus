//! Expanding parsed `VEVENT`s into windowed, capped occurrences with `RRULE`,
//! `RDATE`, `EXDATE` and `RECURRENCE-ID` overrides.

use std::collections::{BTreeMap, HashSet};
use std::str::FromStr;

use chrono::{DateTime, Duration, NaiveDate, NaiveDateTime, SecondsFormat, TimeZone, Utc};
use rrule::{RRule, RRuleSet, Unvalidated};
use sha2::{Digest, Sha256};

use super::parse::{IcsTime, RawCalendar, RawEvent, TimeSpec};
use super::tz::{parse_naive_datetime, LocalZone, ResolvedZone, ZoneMap};
use super::{ParsedEvent, ParsedFeed, MAX_OCCURRENCES, WINDOW_FUTURE_DAYS, WINDOW_PAST_DAYS};

/// Expands `cal` around `now` (180 days back to 400 days ahead, capped at
/// [`MAX_OCCURRENCES`]).
pub fn expand(cal: &RawCalendar, now: DateTime<Utc>, local: LocalZone) -> ParsedFeed {
    let window_start = now - Duration::days(WINDOW_PAST_DAYS);
    let window_end = now + Duration::days(WINDOW_FUTURE_DAYS);

    // Group VEVENTs by UID so RECURRENCE-ID overrides suppress their master's
    // occurrence regardless of order in the feed.
    let mut by_uid: BTreeMap<&str, Vec<&RawEvent>> = BTreeMap::new();
    for ev in &cal.events {
        by_uid.entry(ev.uid.as_str()).or_default().push(ev);
    }

    let mut out = Vec::new();
    let mut truncated = false;

    for events in by_uid.values() {
        if out.len() >= MAX_OCCURRENCES {
            truncated = true;
            break;
        }

        let mut masters = Vec::new();
        let mut overrides = Vec::new();
        for &ev in events {
            if ev.recurrence_id.is_some() {
                overrides.push(ev);
            } else {
                masters.push(ev);
            }
        }

        let mut overridden_instants: HashSet<DateTime<Utc>> = HashSet::new();
        let mut overridden_dates: HashSet<NaiveDate> = HashSet::new();

        for &ov in &overrides {
            if let Some(rec_id) = &ov.recurrence_id {
                let instant = ics_time_to_utc(rec_id, &cal.zones, local);
                overridden_instants.insert(instant);
                if let IcsTime::Date(d) = rec_id {
                    overridden_dates.insert(*d);
                }
            }
            if ov.cancelled {
                continue;
            }
            if let Some(item) = single_occurrence(ov, &cal.zones, local, window_start, window_end) {
                if out.len() >= MAX_OCCURRENCES {
                    truncated = true;
                    break;
                }
                out.push(item);
            }
        }

        for &master in &masters {
            if master.cancelled {
                continue;
            }
            let remaining = MAX_OCCURRENCES.saturating_sub(out.len());
            let (mut items, hit_cap) = expand_master(
                master,
                &cal.zones,
                local,
                window_start,
                window_end,
                &overridden_instants,
                &overridden_dates,
                remaining,
            );
            out.append(&mut items);
            if hit_cap {
                truncated = true;
                break;
            }
        }
    }

    out.sort_by(|a, b| a.start_at.cmp(&b.start_at).then_with(|| a.key.cmp(&b.key)));
    // Deduplicate identical (uid, start_at) keys in case of duplicate entries.
    let mut seen = HashSet::with_capacity(out.len());
    out.retain(|e| seen.insert(e.key.clone()));

    ParsedFeed {
        cal_name: cal.name.clone(),
        events: out,
        truncated,
    }
}

#[allow(clippy::too_many_arguments)]
fn expand_master(
    ev: &RawEvent,
    zones: &ZoneMap,
    local: LocalZone,
    window_start: DateTime<Utc>,
    window_end: DateTime<Utc>,
    overridden_instants: &HashSet<DateTime<Utc>>,
    overridden_dates: &HashSet<NaiveDate>,
    budget: usize,
) -> (Vec<ParsedEvent>, bool) {
    let mut excluded_instants = overridden_instants.clone();
    let mut excluded_dates = overridden_dates.clone();
    for ex in &ev.exdates {
        excluded_instants.insert(ics_time_to_utc(ex, zones, local));
        if let IcsTime::Date(d) = ex {
            excluded_dates.insert(*d);
        }
    }

    let is_repeating = !ev.rrules.is_empty() || !ev.rdates.is_empty();
    if !is_repeating {
        let start_utc = ics_time_to_utc(&ev.dtstart, zones, local);
        if is_excluded(
            &ev.dtstart,
            start_utc,
            local,
            &excluded_instants,
            &excluded_dates,
        ) {
            return (Vec::new(), false);
        }
        let Some(item) = single_occurrence(ev, zones, local, window_start, window_end) else {
            return (Vec::new(), false);
        };
        if budget == 0 {
            return (Vec::new(), true);
        }
        return (vec![item], false);
    }

    match &ev.dtstart {
        IcsTime::Date(start_date) => expand_all_day_repeating(
            ev,
            *start_date,
            zones,
            local,
            window_start,
            window_end,
            &excluded_instants,
            &excluded_dates,
            budget,
        ),
        IcsTime::DateTime { naive, spec } => expand_timed_repeating(
            ev,
            *naive,
            spec,
            zones,
            local,
            window_start,
            window_end,
            &excluded_instants,
            &excluded_dates,
            budget,
        ),
    }
}

#[allow(clippy::too_many_arguments)]
fn expand_all_day_repeating(
    ev: &RawEvent,
    start_date: NaiveDate,
    zones: &ZoneMap,
    local: LocalZone,
    window_start: DateTime<Utc>,
    window_end: DateTime<Utc>,
    excluded_instants: &HashSet<DateTime<Utc>>,
    excluded_dates: &HashSet<NaiveDate>,
    budget: usize,
) -> (Vec<ParsedEvent>, bool) {
    let span_days = all_day_span_days(ev, start_date);
    let search_start_date =
        local.date_of(window_start) - Duration::days(span_days.unwrap_or(1) + 1);
    let search_end_date = local.date_of(window_end) + Duration::days(1);

    let mut dates: Vec<NaiveDate> = Vec::new();
    let mut hit_cap = false;

    if ev.rrules.is_empty() {
        dates.push(start_date);
    } else {
        let start_utc =
            rrule::Tz::UTC.from_utc_datetime(&start_date.and_hms_opt(0, 0, 0).expect("midnight"));
        let after = rrule::Tz::UTC
            .from_utc_datetime(&search_start_date.and_hms_opt(0, 0, 0).expect("midnight"));
        let before = rrule::Tz::UTC
            .from_utc_datetime(&search_end_date.and_hms_opt(23, 59, 59).expect("end of day"));
        let raw_limit = budget
            .saturating_add(excluded_dates.len())
            .saturating_add(excluded_instants.len())
            .saturating_add(2);
        let wall = |utc| local.wall_of(utc);
        let (expanded, limited) = expand_rrule_set(
            start_utc,
            &ev.rrules,
            after,
            before,
            raw_limit,
            &UntilFrame::Wall(&wall),
        );
        if limited {
            hit_cap = true;
        }
        dates.extend(expanded.into_iter().map(|d| d.date_naive()));
    }

    for rd in &ev.rdates {
        match rd {
            IcsTime::Date(d) => dates.push(*d),
            other => dates.push(local.date_of(ics_time_to_utc(other, zones, local))),
        }
    }

    dates.sort();
    dates.dedup();

    let mut out = Vec::new();
    for date in dates {
        let start_utc = local.midnight_utc(date);
        let end_utc = span_days.map(|days| local.midnight_utc(date + Duration::days(days)));
        let eff_end = end_utc.unwrap_or_else(|| local.midnight_utc(date + Duration::days(1)));
        if start_utc > window_end || eff_end < window_start {
            continue;
        }
        if excluded_dates.contains(&date) || excluded_instants.contains(&start_utc) {
            continue;
        }
        if out.len() >= budget {
            hit_cap = true;
            break;
        }
        out.push(build_event(ev, start_utc, end_utc, true));
    }

    (out, hit_cap)
}

#[allow(clippy::too_many_arguments)]
fn expand_timed_repeating(
    ev: &RawEvent,
    start_naive: NaiveDateTime,
    spec: &TimeSpec,
    zones: &ZoneMap,
    local: LocalZone,
    window_start: DateTime<Utc>,
    window_end: DateTime<Utc>,
    excluded_instants: &HashSet<DateTime<Utc>>,
    excluded_dates: &HashSet<NaiveDate>,
    budget: usize,
) -> (Vec<ParsedEvent>, bool) {
    let duration = timed_duration(ev, zones, local);
    let pad = duration.unwrap_or(Duration::zero()).max(Duration::zero()) + Duration::days(1);
    let search_start = window_start - pad;
    let search_end = window_end + Duration::days(1);

    let mut instants: Vec<DateTime<Utc>> = Vec::new();
    let mut hit_cap = false;

    if ev.rrules.is_empty() {
        instants.push(ics_time_to_utc(&ev.dtstart, zones, local));
    } else {
        let raw_limit = budget
            .saturating_add(excluded_instants.len())
            .saturating_add(excluded_dates.len())
            .saturating_add(2);
        let (expanded, limited) = match spec {
            TimeSpec::Utc => {
                let start_tz = rrule::Tz::UTC.from_utc_datetime(&start_naive);
                let after = search_start.with_timezone(&rrule::Tz::UTC);
                let before = search_end.with_timezone(&rrule::Tz::UTC);
                let frame = UntilFrame::Zone(rrule::Tz::UTC);
                let (ds, lim) =
                    expand_rrule_set(start_tz, &ev.rrules, after, before, raw_limit, &frame);
                (ds.into_iter().map(|d| d.with_timezone(&Utc)).collect(), lim)
            }
            TimeSpec::Tzid(tzid) => match zones.resolve(tzid) {
                ResolvedZone::Iana(iana) => {
                    let rtz = rrule::Tz::Tz(iana);
                    let start_tz = match rtz.from_local_datetime(&start_naive) {
                        chrono::LocalResult::Single(dt) => dt,
                        chrono::LocalResult::Ambiguous(first, _) => first,
                        chrono::LocalResult::None => {
                            let utc = ics_time_to_utc(&ev.dtstart, zones, local);
                            utc.with_timezone(&rtz)
                        }
                    };
                    let after = search_start.with_timezone(&rtz);
                    let before = search_end.with_timezone(&rtz);
                    let frame = UntilFrame::Zone(rtz);
                    let (ds, lim) =
                        expand_rrule_set(start_tz, &ev.rrules, after, before, raw_limit, &frame);
                    (ds.into_iter().map(|d| d.with_timezone(&Utc)).collect(), lim)
                }
                ResolvedZone::Embedded(vtz) => {
                    // Expand wall clock in UTC, then apply the embedded VTIMEZONE
                    // offset to each wall-clock occurrence so DST shifts stay exact.
                    let start_wall = rrule::Tz::UTC.from_utc_datetime(&start_naive);
                    let after = (search_start - Duration::days(1)).with_timezone(&rrule::Tz::UTC);
                    let before = (search_end + Duration::days(1)).with_timezone(&rrule::Tz::UTC);
                    let wall = |utc| vtz.utc_to_naive(utc);
                    let frame = UntilFrame::Wall(&wall);
                    let (ds, lim) =
                        expand_rrule_set(start_wall, &ev.rrules, after, before, raw_limit, &frame);
                    (
                        ds.into_iter()
                            .map(|d| vtz.naive_to_utc(d.naive_utc()))
                            .collect(),
                        lim,
                    )
                }
                ResolvedZone::Local => expand_floating_rrule(
                    start_naive,
                    &ev.rrules,
                    search_start,
                    search_end,
                    local,
                    raw_limit,
                ),
            },
            TimeSpec::Floating => expand_floating_rrule(
                start_naive,
                &ev.rrules,
                search_start,
                search_end,
                local,
                raw_limit,
            ),
        };
        if limited {
            hit_cap = true;
        }
        instants.extend(expanded);
    }

    for rd in &ev.rdates {
        instants.push(ics_time_to_utc(rd, zones, local));
    }

    instants.sort();
    instants.dedup();

    let mut out = Vec::new();
    for start_utc in instants {
        let end_utc = duration.map(|d| start_utc + d);
        let eff_end = end_utc.unwrap_or(start_utc);
        if start_utc > window_end || eff_end < window_start {
            continue;
        }
        if excluded_instants.contains(&start_utc)
            || excluded_dates.contains(&local.date_of(start_utc))
        {
            continue;
        }
        if out.len() >= budget {
            hit_cap = true;
            break;
        }
        out.push(build_event(ev, start_utc, end_utc, false));
    }

    (out, hit_cap)
}

fn expand_floating_rrule(
    start_naive: NaiveDateTime,
    rrules: &[String],
    search_start: DateTime<Utc>,
    search_end: DateTime<Utc>,
    local: LocalZone,
    raw_limit: usize,
) -> (Vec<DateTime<Utc>>, bool) {
    let start_wall = rrule::Tz::UTC.from_utc_datetime(&start_naive);
    let after = (search_start - Duration::days(1)).with_timezone(&rrule::Tz::UTC);
    let before = (search_end + Duration::days(1)).with_timezone(&rrule::Tz::UTC);
    let wall = |utc| local.wall_of(utc);
    let frame = UntilFrame::Wall(&wall);
    let (ds, lim) = expand_rrule_set(start_wall, rrules, after, before, raw_limit, &frame);
    (
        ds.into_iter()
            .map(|d| local.naive_to_utc(d.naive_utc()))
            .collect(),
        lim,
    )
}

fn expand_rrule_set(
    dtstart: DateTime<rrule::Tz>,
    rules: &[String],
    after: DateTime<rrule::Tz>,
    before: DateTime<rrule::Tz>,
    limit: usize,
    until: &UntilFrame,
) -> (Vec<DateTime<rrule::Tz>>, bool) {
    let mut set = RRuleSet::new(dtstart);
    let mut added = 0usize;
    for raw_rule in rules {
        let normalized = normalize_rrule_until(raw_rule, until);
        if let Ok(unvalidated) = RRule::<Unvalidated>::from_str(&normalized) {
            if let Ok(validated) = unvalidated.validate(dtstart) {
                set = set.rrule(validated);
                added += 1;
            }
        }
    }
    if added == 0 {
        return (vec![dtstart], false);
    }
    let result = set
        .after(after)
        .before(before)
        .all(limit.clamp(1, u16::MAX as usize) as u16);
    (result.dates, result.limited)
}

/// The frame a rule expands in, which its `UNTIL` must be written in too.
enum UntilFrame<'a> {
    /// Real instants in this zone (DTSTART in UTC or an IANA zone): a date
    /// or floating `UNTIL` is wall clock here, read as the instant it names.
    Zone(rrule::Tz),
    /// Wall clock written as UTC (an embedded `VTIMEZONE`, floating times,
    /// all-day dates): a `Z` `UNTIL` is a real instant, turned into the wall
    /// clock this maps it to.
    Wall(&'a dyn Fn(DateTime<Utc>) -> NaiveDateTime),
}

/// Rewrites `UNTIL` as the `Z` time `rrule`'s strict validator wants, in the
/// rule's expansion frame: RFC 5545 makes it UTC when DTSTART has a zone and
/// floating when DTSTART floats, and feeds break both ways.
fn normalize_rrule_until(rule: &str, frame: &UntilFrame) -> String {
    let mut parts = Vec::new();
    for part in rule.split(';') {
        if let Some((k, v)) = part.split_once('=') {
            if k.eq_ignore_ascii_case("UNTIL") {
                if let Some(at) = until_in_frame(v.trim(), frame) {
                    parts.push(format!("UNTIL={}Z", at.format("%Y%m%dT%H%M%S")));
                    continue;
                }
            }
        }
        parts.push(part.to_string());
    }
    parts.join(";")
}

fn until_in_frame(raw: &str, frame: &UntilFrame) -> Option<NaiveDateTime> {
    let (wall, utc) = if let Some(stamp) = raw.strip_suffix(['Z', 'z']) {
        (None, Some(parse_naive_datetime(stamp)?))
    } else if raw.len() == 8 {
        let date = NaiveDate::parse_from_str(raw, "%Y%m%d").ok()?;
        (date.and_hms_opt(23, 59, 59), None)
    } else {
        (Some(parse_naive_datetime(raw)?), None)
    };
    match (frame, wall, utc) {
        (UntilFrame::Zone(_), None, utc) => utc,
        (UntilFrame::Zone(tz), Some(wall), _) => Some(wall_to_utc(tz, wall)),
        (UntilFrame::Wall(_), Some(wall), _) => Some(wall),
        (UntilFrame::Wall(to_wall), None, utc) => utc.map(|u| to_wall(Utc.from_utc_datetime(&u))),
    }
}

/// The UTC time of a wall clock in `tz`; the later instant when the clock
/// repeats (an `UNTIL` is inclusive), an hour on when it is skipped.
fn wall_to_utc(tz: &rrule::Tz, wall: NaiveDateTime) -> NaiveDateTime {
    tz.from_local_datetime(&wall)
        .latest()
        .or_else(|| {
            tz.from_local_datetime(&(wall + Duration::hours(1)))
                .latest()
        })
        .map(|dt| dt.naive_utc())
        .unwrap_or(wall)
}

fn single_occurrence(
    ev: &RawEvent,
    zones: &ZoneMap,
    local: LocalZone,
    window_start: DateTime<Utc>,
    window_end: DateTime<Utc>,
) -> Option<ParsedEvent> {
    match &ev.dtstart {
        IcsTime::Date(start_date) => {
            let start_utc = local.midnight_utc(*start_date);
            let span = all_day_span_days(ev, *start_date);
            let end_utc = span.map(|days| local.midnight_utc(*start_date + Duration::days(days)));
            let eff_end =
                end_utc.unwrap_or_else(|| local.midnight_utc(*start_date + Duration::days(1)));
            if start_utc > window_end || eff_end < window_start {
                return None;
            }
            Some(build_event(ev, start_utc, end_utc, true))
        }
        IcsTime::DateTime { .. } => {
            let start_utc = ics_time_to_utc(&ev.dtstart, zones, local);
            let end_utc = timed_duration(ev, zones, local).map(|d| start_utc + d);
            let eff_end = end_utc.unwrap_or(start_utc);
            if start_utc > window_end || eff_end < window_start {
                return None;
            }
            Some(build_event(ev, start_utc, end_utc, false))
        }
    }
}

fn all_day_span_days(ev: &RawEvent, start_date: NaiveDate) -> Option<i64> {
    if let Some(IcsTime::Date(end_date)) = &ev.dtend {
        let diff = (*end_date - start_date).num_days();
        return Some(diff.max(1));
    }
    if let Some(dur) = ev.duration {
        return Some(dur.whole_days_min_one());
    }
    None
}

fn timed_duration(ev: &RawEvent, zones: &ZoneMap, local: LocalZone) -> Option<Duration> {
    if let Some(dtend) = &ev.dtend {
        let start = ics_time_to_utc(&ev.dtstart, zones, local);
        let end = ics_time_to_utc(dtend, zones, local);
        if end > start {
            return Some(end - start);
        }
        return None;
    }
    ev.duration
        .map(|d| d.as_chrono())
        .filter(|d| *d > Duration::zero())
}

fn is_excluded(
    time: &IcsTime,
    utc: DateTime<Utc>,
    local: LocalZone,
    excluded_instants: &HashSet<DateTime<Utc>>,
    excluded_dates: &HashSet<NaiveDate>,
) -> bool {
    if excluded_instants.contains(&utc) {
        return true;
    }
    match time {
        IcsTime::Date(d) => excluded_dates.contains(d),
        IcsTime::DateTime { .. } => excluded_dates.contains(&local.date_of(utc)),
    }
}

fn ics_time_to_utc(time: &IcsTime, zones: &ZoneMap, local: LocalZone) -> DateTime<Utc> {
    match time {
        IcsTime::Date(date) => local.midnight_utc(*date),
        IcsTime::DateTime { naive, spec } => match spec {
            TimeSpec::Utc => Utc.from_utc_datetime(naive),
            TimeSpec::Floating => local.naive_to_utc(*naive),
            TimeSpec::Tzid(tzid) => match zones.resolve(tzid) {
                ResolvedZone::Iana(iana) => LocalZone::Fixed(iana).naive_to_utc(*naive),
                ResolvedZone::Embedded(vtz) => vtz.naive_to_utc(*naive),
                ResolvedZone::Local => local.naive_to_utc(*naive),
            },
        },
    }
}

fn build_event(
    ev: &RawEvent,
    start_utc: DateTime<Utc>,
    end_utc: Option<DateTime<Utc>>,
    all_day: bool,
) -> ParsedEvent {
    let start_at = fmt_utc(start_utc);
    let end_at = end_utc.map(fmt_utc);
    let key = occurrence_key(&ev.uid, &start_at);
    ParsedEvent {
        key,
        title: ev.summary.clone(),
        start_at,
        end_at,
        all_day,
        location: ev.location.clone(),
        description: ev.description.clone(),
        url: ev.url.clone(),
    }
}

fn fmt_utc(dt: DateTime<Utc>) -> String {
    dt.to_rfc3339_opts(SecondsFormat::Secs, true)
}

/// Stable 16-hex-character hash of `UID + \0 + occurrence start_at`.
fn occurrence_key(uid: &str, start_at: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(uid.as_bytes());
    hasher.update([0u8]);
    hasher.update(start_at.as_bytes());
    let digest = hasher.finalize();
    let mut out = String::with_capacity(16);
    for b in &digest[..8] {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

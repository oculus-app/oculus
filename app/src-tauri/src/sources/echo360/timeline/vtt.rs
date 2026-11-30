//! WebVTT at the block level: cues retimed or dropped, every other block kept
//! as it is, and the marker that says a file is in lecture time.

use std::collections::BTreeSet;

/// The block that marks a saved transcript as converted to lecture time. A
/// NOTE block has no `-->` line, so every cue parser skips it (`parseVtt`,
/// `chapters::parse_transcript`, `cue_gaps`).
pub const MARKER: &str = "NOTE oculus: lecture time";

/// The file's blocks, line endings normalised, blank runs collapsed.
fn blocks(vtt: &str) -> Vec<String> {
    vtt.replace("\r\n", "\n")
        .split("\n\n")
        .map(|b| b.trim_matches('\n').to_string())
        .filter(|b| !b.trim().is_empty())
        .collect()
}

fn join(blocks: &[String]) -> String {
    let mut out = blocks.join("\n\n");
    out.push('\n');
    out
}

fn is_header(block: &str) -> bool {
    block.starts_with("WEBVTT")
}

/// Whether `vtt` carries [`MARKER`] as the block after its header, where
/// [`to_lecture_time`] puts it, so the file's first KB or so is enough.
pub fn is_lecture_time(vtt: &str) -> bool {
    let text = vtt.replace("\r\n", "\n");
    let mut blocks = text
        .split("\n\n")
        .map(|b| b.trim_matches('\n'))
        .filter(|b| !b.trim().is_empty());
    let after_header = match blocks.next() {
        Some(first) if is_header(first) => blocks.next(),
        other => other,
    };
    after_header.and_then(|b| b.lines().next()).map(str::trim) == Some(MARKER)
}

/// Seconds out of `HH:MM:SS.mmm` or `MM:SS.mmm`, as `parseVtt` reads them.
fn secs(stamp: &str) -> Option<f64> {
    let parts: Vec<&str> = stamp.trim().split(':').collect();
    let n = |s: &str| s.trim().parse::<f64>().ok();
    match parts.len() {
        3 => Some(n(parts[0])? * 3600.0 + n(parts[1])? * 60.0 + n(parts[2])?),
        2 => Some(n(parts[0])? * 60.0 + n(parts[1])?),
        _ => None,
    }
}

fn stamp(secs: f64) -> String {
    let ms = (secs.max(0.0) * 1000.0).round() as u64;
    format!(
        "{:02}:{:02}:{:02}.{:03}",
        ms / 3_600_000,
        ms / 60_000 % 60,
        ms / 1000 % 60,
        ms % 1000
    )
}

/// A timing line's start, end and cue settings.
fn timing(line: &str) -> Option<(f64, f64, &str)> {
    let (start, rest) = line.split_once(" --> ")?;
    let rest = rest.trim_start();
    let (end, settings) = rest.split_once(char::is_whitespace).unwrap_or((rest, ""));
    Some((secs(start)?, secs(end)?, settings.trim()))
}

/// A cue block's start and end, with the line index of its timing.
fn cue(block: &str) -> Option<(usize, f64, f64)> {
    block.lines().enumerate().find_map(|(i, line)| {
        let (start, end, _) = timing(line)?;
        Some((i, start, end))
    })
}

/// Every cue through `retime`, which gives its new start and end or `None`
/// to drop it. Blocks after a dropped cue go with it until the next cue:
/// Echo360 follows each cue with a `NOTE CONF` block about it.
fn map_cues(vtt: &str, retime: impl Fn(f64, f64) -> Option<(f64, f64)>) -> Vec<String> {
    let mut out = Vec::new();
    let mut dropping = false;
    for block in blocks(vtt) {
        let Some((at, start, end)) = cue(&block) else {
            if !dropping || is_header(&block) {
                out.push(block);
            }
            continue;
        };
        let Some((start, end)) = retime(start, end) else {
            dropping = true;
            continue;
        };
        dropping = false;
        let lines: Vec<String> = block
            .lines()
            .enumerate()
            .map(|(i, line)| {
                if i != at {
                    return line.to_string();
                }
                let settings = timing(line).map(|(_, _, s)| s).unwrap_or_default();
                let mut timed = format!("{} --> {}", stamp(start), stamp(end));
                if !settings.is_empty() {
                    timed.push(' ');
                    timed.push_str(settings);
                }
                timed
            })
            .collect();
        out.push(lines.join("\n"));
    }
    out
}

/// `vtt` in lecture time, given the seconds of file before lecture time 0 it
/// was timed with, and marked. A cue whose midpoint is before that is the
/// intro's and is dropped; the rest move back, clamped at 0. 0 only marks.
/// A marked file comes back as it is, so converting twice changes nothing.
pub fn to_lecture_time(vtt: &str, intro: f64) -> String {
    if is_lecture_time(vtt) {
        return vtt.to_string();
    }
    let mut out = if intro > 0.0 {
        map_cues(vtt, |start, end| {
            ((start + end) / 2.0 >= intro)
                .then(|| ((start - intro).max(0.0), (end - intro).max(0.0)))
        })
    } else {
        blocks(vtt)
    };
    let at = match out.first() {
        Some(first) if is_header(first) => 1,
        _ => {
            out.insert(0, "WEBVTT".to_string());
            1
        }
    };
    out.insert(at, MARKER.to_string());
    join(&out)
}

/// Every cue moved later by `secs`; `vtt` as it is for 0.
pub fn shifted(vtt: &str, secs: f64) -> String {
    if secs == 0.0 {
        return vtt.to_string();
    }
    join(&map_cues(vtt, |start, end| {
        Some((start + secs, end + secs))
    }))
}

/// The words of the cues that start before `before`: tags such as
/// `<v Speaker 0>` dropped, lowercased, `[a-z0-9]+` runs only. For an
/// Echo360 VTT timed to the whole file, the intro's voice-over.
pub fn words_before(vtt: &str, before: f64) -> BTreeSet<String> {
    let mut words = BTreeSet::new();
    for block in blocks(vtt) {
        let Some((at, start, _)) = cue(&block) else {
            continue;
        };
        if start >= before {
            continue;
        }
        let text: String = block.lines().skip(at + 1).collect::<Vec<_>>().join(" ");
        let mut plain = String::with_capacity(text.len());
        let mut in_tag = false;
        for ch in text.chars() {
            match ch {
                '<' => {
                    in_tag = true;
                    plain.push(' ');
                }
                '>' if in_tag => in_tag = false,
                _ if !in_tag => plain.push(ch.to_ascii_lowercase()),
                _ => {}
            }
        }
        words.extend(
            plain
                .split(|c: char| !(c.is_ascii_lowercase() || c.is_ascii_digit()))
                .filter(|w| !w.is_empty())
                .map(str::to_string),
        );
    }
    words
}

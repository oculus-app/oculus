//! Terminal output: colour, the sync reporter and the agent event printer.

use super::*;

pub(crate) fn truncate(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        format!("{}…", s.chars().take(max - 1).collect::<String>())
    }
}

/// Prints `harness::run_once` events. `show_text` is off where the reply is
/// JSON this binary prints itself (`oculus lecture`).
pub(crate) struct AgentPrinter {
    show_text: bool,
    /// The cursor is mid-line inside streamed text.
    mid: Mutex<bool>,
}

impl AgentPrinter {
    pub(crate) fn new(show_text: bool) -> Self {
        AgentPrinter {
            show_text,
            mid: Mutex::new(false),
        }
    }

    pub(crate) fn print(&self, ev: &app_lib::harness::HarnessEvent) {
        use app_lib::harness::HarnessEvent;
        let mut out = std::io::stdout();
        let mut mid = self.mid.lock().unwrap();
        let end_line = |mid: &mut bool, out: &mut std::io::Stdout| {
            if *mid {
                let _ = writeln!(out);
                *mid = false;
            }
        };
        match ev {
            HarnessEvent::SessionStarted {
                provider_session_id,
                model,
                cwd,
            } => {
                let _ = writeln!(
                    out,
                    "{} session {provider_session_id}{} in {cwd}",
                    paint("·", DIM),
                    model
                        .as_ref()
                        .map(|m| format!(" ({m})"))
                        .unwrap_or_default()
                );
            }
            HarnessEvent::AssistantDelta { text, .. } => {
                if self.show_text {
                    let _ = write!(out, "{text}");
                    *mid = true;
                }
            }
            HarnessEvent::AssistantMessage { text, .. } => {
                if self.show_text {
                    end_line(&mut mid, &mut out);
                } else {
                    let _ = writeln!(
                        out,
                        "{}",
                        paint(
                            &format!("  · replied ({} chars)", text.chars().count()),
                            DIM
                        )
                    );
                }
            }
            HarnessEvent::Thinking { text, .. } => {
                end_line(&mut mid, &mut out);
                let first = text.lines().next().unwrap_or("");
                let _ = writeln!(out, "{}", paint(&format!("  thinking: {first}"), DIM));
            }
            HarnessEvent::ToolStarted { kind, title, .. } => {
                end_line(&mut mid, &mut out);
                let _ = writeln!(out, "{}", paint(&format!("  ▸ {kind:?}: {title}"), DIM));
            }
            HarnessEvent::ToolFinished { ok, output, .. } => {
                let first = output.lines().next().unwrap_or("");
                let mark = if *ok { "✓" } else { "✗" };
                let _ = writeln!(out, "{}", paint(&format!("    {mark} {first}"), DIM));
            }
            HarnessEvent::Usage {
                context_tokens,
                cost_usd,
                ..
            } => {
                end_line(&mut mid, &mut out);
                let mut s = String::from("  usage:");
                if let Some(c) = context_tokens {
                    s.push_str(&format!(" {c} context tokens"));
                }
                if let Some(c) = cost_usd {
                    s.push_str(&format!(", ${c:.3}"));
                }
                let _ = writeln!(out, "{}", paint(&s, DIM));
            }
            HarnessEvent::RateLimits { windows } => {
                let parts: Vec<String> = windows
                    .iter()
                    .map(|w| format!("{} {:.0}%", w.label, w.used_percent))
                    .collect();
                let _ = writeln!(
                    out,
                    "{}",
                    paint(&format!("  limits: {}", parts.join(", ")), DIM)
                );
            }
            HarnessEvent::Error { message, .. } => {
                end_line(&mut mid, &mut out);
                let _ = writeln!(out, "{} {message}", paint("error:", RED));
            }
            HarnessEvent::UnpromptedTurn { after } => {
                end_line(&mut mid, &mut out);
                let why = if after.is_empty() {
                    "on its own".to_string()
                } else {
                    format!("after {}", after.join(", "))
                };
                let _ = writeln!(out, "{}", paint(&format!("· continued {why}"), DIM));
            }
            HarnessEvent::TurnFinished { status, .. } => {
                end_line(&mut mid, &mut out);
                let _ = writeln!(out, "{}", paint(&format!("· turn {status}"), DIM));
            }
            _ => {}
        }
        let _ = out.flush();
    }
}

pub(crate) use app_lib::lectures::chapters::hms as clock;

/// One line per artifact, remembered for one database write at the end.
/// Courses sync side by side, so each keeps its own phase.
pub(crate) struct TermReporter {
    courses: Mutex<Courses>,
    written: std::sync::Arc<Mutex<Vec<FileEvent>>>,
}

impl TermReporter {
    pub(crate) fn new() -> Self {
        TermReporter {
            courses: Mutex::new(Courses::default()),
            written: Default::default(),
        }
    }
    pub(crate) fn sink(&self) -> std::sync::Arc<Mutex<Vec<FileEvent>>> {
        std::sync::Arc::clone(&self.written)
    }
}

/// What the terminal has said about each course.
#[derive(Default)]
struct Courses {
    /// Every course seen, with its current phase and that phase's counts.
    phase: HashMap<String, (String, usize, usize)>,
    /// Started and not yet complete.
    running: std::collections::BTreeSet<String>,
    /// The course whose `complete` the next subject count follows.
    completed: Option<String>,
}

/// The phases that count their items as they go.
const COUNTED: [&str; 3] = ["modules", "ed", "ed_lessons"];

impl Courses {
    /// The course's header, the first time it is seen.
    fn see(&mut self, code: &str) -> Option<String> {
        if self.phase.contains_key(code) {
            return None;
        }
        self.phase.insert(code.to_string(), Default::default());
        self.running.insert(code.to_string());
        Some(paint(code, BOLD))
    }

    fn progress(&mut self, p: &Progress) -> Option<String> {
        let header = self.see(&p.course);
        if p.phase == "complete" {
            self.running.remove(&p.course);
            self.completed = Some(p.course.clone());
        } else {
            self.phase
                .insert(p.course.clone(), (p.phase.clone(), p.done, p.total));
        }
        header
    }

    /// The run's count after a course completes, on the file lines' grid.
    fn subjects(&mut self, done: usize, total: usize) -> Option<String> {
        let code = self.completed.take()?;
        Some(format!(
            "  {} {}  {}",
            paint(&format!("{:<13}", "complete"), GREEN),
            paint(&format!("{:>7}", format!("{done}/{total}")), DIM),
            short_code(&code)
        ))
    }

    /// The course's short code while another course runs beside it, so an
    /// interleaved line still says whose it is.
    fn tag(&self, code: &str) -> String {
        if self.running.len() > 1 {
            short_code(code).to_string()
        } else {
            String::new()
        }
    }

    fn file(&mut self, f: &FileEvent) -> Vec<String> {
        let mut lines: Vec<String> = self.see(&f.code).into_iter().collect();
        let (phase, done, total) = self.phase.get(&f.code).cloned().unwrap_or_default();
        let counter = if COUNTED.contains(&phase.as_str()) && total > 0 {
            format!("{done}/{total}")
        } else {
            String::new()
        };
        // The course is the header or the tag, so drop `courses/CODE/`.
        let short = app_lib::library::layout::within_course(&f.relative_path);
        let size = if f.action == "removed" {
            format!("{:>9}", "removed")
        } else {
            format!("{:>9}", human_bytes(f.size_bytes))
        };
        // Pad before painting: escape codes count toward a width specifier.
        lines.push(format!(
            "  {} {} {}  {short:<52} {}",
            paint(&format!("{phase:<13}"), DIM),
            paint(&format!("{counter:>7}"), DIM),
            paint(&format!("{:<10}", self.tag(&f.code)), DIM),
            paint(&size, DIM)
        ));
        lines
    }

    fn file_failed(&self, f: &sync::FileFailed) -> String {
        let (code, short) = app_lib::library::layout::split_course(&f.relative_path)
            .unwrap_or(("", &f.relative_path));
        let tag = self.tag(code);
        let tag = if tag.is_empty() {
            tag
        } else {
            format!("{tag} ")
        };
        format!("  {} {tag}{short}: {}", paint("error", RED), f.error)
    }
}

/// `COMP10001_2026_SM1` → `COMP10001`: the code before its year, as the app
/// shows it.
fn short_code(code: &str) -> &str {
    code.match_indices('_')
        .find(|&(i, _)| {
            let year = &code.as_bytes()[i + 1..];
            year.len() >= 4
                && (year.starts_with(b"19") || year.starts_with(b"20"))
                && year[..4].iter().all(u8::is_ascii_digit)
                && year.get(4).is_none_or(|&b| b == b'_')
        })
        .map_or(code, |(i, _)| &code[..i])
}

impl Reporter for TermReporter {
    fn progress(&self, p: &Progress) {
        if let Some(header) = self.courses.lock().unwrap().progress(p) {
            println!("{header}");
        }
    }

    fn subjects(&self, done: usize, total: usize) {
        if let Some(line) = self.courses.lock().unwrap().subjects(done, total) {
            println!("{line}");
        }
    }

    fn file(&self, f: &FileEvent) {
        for line in self.courses.lock().unwrap().file(f) {
            println!("{line}");
        }
        let _ = std::io::stdout().flush();
        self.written.lock().unwrap().push(f.clone());
    }

    fn file_failed(&self, f: &sync::FileFailed) {
        eprintln!("{}", self.courses.lock().unwrap().file_failed(f));
    }

    fn log(&self, level: &str, course: &str, message: &str) {
        let tag = match level {
            "error" => paint("error", RED),
            "warning" => paint("warn", YELLOW),
            _ => paint("info", DIM),
        };
        eprintln!("  {tag} {course}: {message}");
    }
}

pub(crate) fn human_bytes(n: u64) -> String {
    if n >= 1024 * 1024 {
        format!("{:.1} MB", n as f64 / (1024.0 * 1024.0))
    } else if n >= 1024 {
        format!("{:.1} KB", n as f64 / 1024.0)
    } else {
        format!("{n} B")
    }
}

pub(crate) const DIM: &str = "\x1b[2m";
pub(crate) const BOLD: &str = "\x1b[1m";
pub(crate) const RED: &str = "\x1b[31m";
pub(crate) const GREEN: &str = "\x1b[32m";
pub(crate) const YELLOW: &str = "\x1b[33m";

pub(crate) fn colour_ok() -> bool {
    static OK: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *OK.get_or_init(|| std::env::var_os("NO_COLOR").is_none() && std::io::stdout().is_terminal())
}

pub(crate) fn paint(s: &str, code: &str) -> String {
    if s.is_empty() || !colour_ok() {
        s.to_string()
    } else {
        format!("{code}{s}\x1b[0m")
    }
}

#[cfg(test)]
mod term_tests {
    use super::*;

    fn progress(course: &str, phase: &str) -> Progress {
        counted(course, phase, 0, 0)
    }

    fn counted(course: &str, phase: &str, done: usize, total: usize) -> Progress {
        Progress {
            done,
            total,
            course: course.into(),
            phase: phase.into(),
            label: String::new(),
        }
    }

    fn file(code: &str, name: &str) -> FileEvent {
        FileEvent {
            subject_id: 1,
            code: code.into(),
            relative_path: format!("courses/{code}/Course/Files/{name}"),
            size_bytes: 2048,
            category: "file".into(),
            canvas_id: None,
            source_url: None,
            source_dates: Default::default(),
            action: "new",
        }
    }

    #[test]
    fn interleaved_courses_keep_their_own_phase_count_header_and_tag() {
        let mut t = Courses::default();
        let mut out = Vec::new();
        let mut say = |lines: Vec<String>| out.extend(lines);
        let (a, b) = ("COMP1_2026_SM1", "MAST2_2026_SM1");

        say(t.progress(&progress(a, "home")).into_iter().collect());
        say(t.file(&file(a, "a.pdf")));
        say(t.progress(&progress(b, "home")).into_iter().collect());
        say(t
            .progress(&counted(a, "modules", 3, 40))
            .into_iter()
            .collect());
        say(t
            .progress(&counted(b, "ed_lessons", 2, 9))
            .into_iter()
            .collect());
        say(t.file(&file(a, "b.pdf")));
        say(t.file(&file(b, "c.pdf")));
        say(t
            .progress(&counted(b, "ed", 120, 403))
            .into_iter()
            .collect());
        say(t.progress(&progress(a, "files")).into_iter().collect());
        say(t.file(&file(b, "d.pdf")));
        say(t.file(&file(a, "e.pdf")));
        say(t.progress(&progress(a, "complete")).into_iter().collect());
        say(t.subjects(1, 2).into_iter().collect());
        say(t.file(&file(b, "f.pdf")));
        // A count with no completion before it prints nothing.
        say(t.subjects(1, 2).into_iter().collect());

        let squash = |l: &String| l.split_whitespace().collect::<Vec<_>>().join(" ");
        let out: Vec<String> = out.iter().map(squash).collect();
        assert_eq!(
            out,
            [
                "COMP1_2026_SM1",
                "home Course/Files/a.pdf 2.0 KB",
                "MAST2_2026_SM1",
                "modules 3/40 COMP1 Course/Files/b.pdf 2.0 KB",
                "ed_lessons 2/9 MAST2 Course/Files/c.pdf 2.0 KB",
                "ed 120/403 MAST2 Course/Files/d.pdf 2.0 KB",
                "files COMP1 Course/Files/e.pdf 2.0 KB",
                "complete 1/2 COMP1",
                "ed 120/403 Course/Files/f.pdf 2.0 KB",
            ]
        );
        assert_eq!(
            squash(&t.file_failed(&sync::FileFailed {
                subject_id: 2,
                relative_path: "courses/MAST2_2026_SM1/Course/Files/g.pdf".into(),
                error: "Download failed.".into(),
            })),
            "error Course/Files/g.pdf: Download failed."
        );
    }

    #[test]
    fn a_short_code_drops_the_year_and_what_follows() {
        assert_eq!(short_code("COMP10001_2026_SM1"), "COMP10001");
        assert_eq!(short_code("MAST_2026"), "MAST");
        assert_eq!(short_code("CS_101"), "CS_101");
        assert_eq!(short_code("PLAIN"), "PLAIN");
    }
}

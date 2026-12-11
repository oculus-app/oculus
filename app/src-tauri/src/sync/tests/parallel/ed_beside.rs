//! A subject's Ed phase runs on its own thread from the moment the subject
//! starts, beside its Canvas phases: it leaves what the Ed-last order leaves,
//! its progress waits for the Canvas phases, and a cancel or a dead Canvas
//! session stops it while it waits at Ed's pacer.

use std::sync::atomic::Ordering;
use std::sync::mpsc;
use std::time::Duration;

use super::equivalence::{assert_same, assert_starts_end, errors, run, Outcome};
use super::{code, subjects, Rig, Twists, COURSES};
use crate::sources::ed::Pacer;
use crate::sync::Engine;

const CANVAS_PHASES: [&str; 5] = ["home", "announcements", "assignments", "modules", "files"];

fn with_ed(seed: u64) -> Twists {
    Twists {
        seed,
        ed: true,
        ..Twists::default()
    }
}

/// Each course's progress as `phase done/total`, in the order sent.
fn progress_of(rig: &Rig, course: &str) -> Vec<String> {
    rig.seen
        .progress
        .lock()
        .unwrap()
        .iter()
        .filter(|p| p.course == course)
        .map(|p| format!("{} {}/{}", p.phase, p.done, p.total))
        .collect()
}

/// Once a course has shown an Ed phase it shows no Canvas phase again, and
/// its last Ed count is the whole board.
fn assert_one_phase_at_a_time(rig: &Rig) {
    for course in 1..=COURSES {
        let events = progress_of(rig, &code(course));
        let first_ed = events
            .iter()
            .position(|e| e.starts_with("ed"))
            .unwrap_or_else(|| panic!("{events:?}"));
        for later in &events[first_ed..] {
            let phase = later.split(' ').next().unwrap();
            assert!(!CANVAS_PHASES.contains(&phase), "{course}: {events:?}");
        }
        assert_eq!(events.last().unwrap(), "complete 0/0", "{events:?}");
        assert_eq!(events[events.len() - 2], "ed 5/5", "{events:?}");
    }
}

/// The manifest with the rig's slide host, whose port is its own, named alike.
fn unport(outcome: &mut Outcome, rig: &Rig) {
    let manifest = String::from_utf8(std::mem::take(&mut outcome.manifest)).unwrap();
    outcome.manifest = manifest.replace(&rig.slide_origin(), "SLIDES").into_bytes();
}

#[test]
fn ed_beside_the_canvas_phases_leaves_what_ed_last_leaves() {
    let (one_rig, mut one) = run("ed-last", with_ed(0), |rig| {
        rig.sequential_engine().with_ed_after_canvas()
    });
    assert_starts_end(&one);
    assert!(errors(&one_rig).is_empty(), "{:?}", errors(&one_rig));
    unport(&mut one, &one_rig);
    let manifest = String::from_utf8_lossy(&one.manifest).into_owned();
    for course in 1..=COURSES {
        let code = code(course);
        let has = |rel: &str| {
            one.tree
                .keys()
                .any(|k| k.starts_with(&format!("{code}/{rel}")))
        };
        assert!(has("Course/Discussion/0005-"), "{code}: the board");
        assert!(has("Course/Lessons/"), "{code}: the lessons");
        let lesson = (1000 + course) * 10 + 1;
        assert!(manifest.contains(&format!("\"ed-slide-{}\"", lesson * 10 + 2)));
    }

    for seed in 1..=5 {
        let (rig, mut many) = run(&format!("ed-beside-{seed}"), with_ed(seed), |rig| {
            rig.engine(4)
        });
        assert_starts_end(&many);
        unport(&mut many, &rig);
        assert_same(&one, &many, &format!("seed {seed}"));
        assert!(errors(&rig).is_empty(), "{:?}", errors(&rig));
        let warnings: Vec<_> = rig.seen.logs.lock().unwrap().clone();
        assert!(
            warnings.iter().all(|(_, _, m)| !m.starts_with("ed")),
            "{warnings:?}"
        );
        assert_one_phase_at_a_time(&rig);
        let mut ed_one = one_rig.ed_paths();
        let mut ed_many = rig.ed_paths();
        ed_one.sort();
        ed_many.sort();
        assert_eq!(ed_one, ed_many, "seed {seed}: the same Ed requests");
    }
}

#[test]
fn a_subjects_first_ed_request_comes_before_its_modules_listing() {
    let twists = Twists {
        modules_wait_for_ed: true,
        ..with_ed(4)
    };
    let (rig, _) = run("ed-first", twists, |rig| rig.engine(4));
    assert_eq!(rig.unheld.load(Ordering::SeqCst), 0);
    let log: Vec<(bool, String)> = rig
        .keyd
        .requests()
        .into_iter()
        .filter(|(h, _)| h["op"] == "forward")
        .map(|(h, _)| (h["secret"] == "ed", h["path"].as_str().unwrap().to_string()))
        .collect();
    for course in 1..=COURSES {
        let ed = 1000 + course;
        let first_ed = log
            .iter()
            .position(|(is_ed, p)| *is_ed && p == &format!("/api/courses/{ed}/lessons"))
            .unwrap();
        let modules = log
            .iter()
            .position(|(is_ed, p)| {
                !*is_ed && p.starts_with(&format!("/api/v1/courses/{course}/modules?"))
            })
            .unwrap();
        assert!(
            first_ed < modules,
            "course {course}: {first_ed} vs {modules}"
        );
    }
}

/// `engine`'s scrape, failing if it has not returned in a minute.
fn scrape_within_a_minute(engine: Engine) -> usize {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(engine.scrape(&subjects()));
    });
    rx.recv_timeout(Duration::from_secs(60))
        .expect("the run did not stop")
}

/// An engine whose Ed requests stop at the pacer after the first two: its
/// clock never moves, so only the run's stop check lets them go.
fn stuck_at_ed(rig: &Rig) -> Engine {
    let (pacer, _clock) = Pacer::on_virtual_time(2.0, false);
    rig.pace_ed(rig.engine(4), pacer)
}

#[test]
fn a_cancel_stops_an_ed_phase_waiting_at_the_pacer() {
    let rig = Rig::new("ed-cancel", with_ed(5));
    rig.seen.cancel_after_files.store(30, Ordering::SeqCst);
    let started = scrape_within_a_minute(stuck_at_ed(&rig));
    assert!(started <= COURSES as usize);
    let logs = rig.seen.logs.lock().unwrap().clone();
    assert!(
        logs.iter()
            .all(|(level, _, m)| level != "error" && !m.starts_with("ed")),
        "{logs:?}"
    );
    assert!(rig.seen.expired.lock().unwrap().is_empty());
}

#[test]
fn a_dead_canvas_session_stops_an_ed_phase_waiting_at_the_pacer() {
    let twists = Twists {
        expire_after_downloads: Some(8),
        ..with_ed(6)
    };
    let rig = Rig::new("ed-expired", twists);
    let started = scrape_within_a_minute(stuck_at_ed(&rig));
    assert!(started <= COURSES as usize);
    assert_eq!(rig.seen.expired.lock().unwrap().len(), 1);
    let errors = errors(&rig);
    assert_eq!(errors.len(), 1, "{errors:?}");
    assert!(errors[0].2.starts_with("Sync stopped at "), "{errors:?}");
    let progress = rig.seen.progress.lock().unwrap().clone();
    assert!(
        progress.iter().all(|p| p.phase != "complete"),
        "{progress:?}"
    );
}

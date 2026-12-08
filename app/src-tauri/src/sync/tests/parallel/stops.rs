//! A parallel run that ends early, or loses one course, and its progress.

use std::sync::atomic::Ordering;
use std::time::{Duration, Instant};

use super::{code, subjects, Rig, Twists, COURSES};

fn touched(paths: &[String], course: i64) -> bool {
    paths.iter().any(|p| {
        p.contains(&format!("/courses/{course}/"))
            || p.contains(&format!("/courses/{course}?"))
            || ["/api/v1/files/", "/download/"].iter().any(|prefix| {
                p.strip_prefix(prefix)
                    .and_then(|rest| rest.split('/').next())
                    .and_then(|id| id.parse::<i64>().ok())
                    .is_some_and(|id| id / 100 == course)
            })
    })
}

#[test]
fn a_dead_session_in_course_three_stops_every_worker_and_says_so_once() {
    let rig = Rig::new(
        "parallel-expiry",
        Twists {
            seed: 3,
            refuse_course: Some(3),
            ..Twists::default()
        },
    );
    let started = rig.engine(4).scrape(&subjects());

    assert_eq!(started, 4, "courses 1 to 4 started, 5 and 6 never");
    let expired = rig.seen.expired.lock().unwrap().clone();
    assert_eq!(expired.len(), 1, "said once: {expired:?}");
    let errors: Vec<_> = rig
        .seen
        .logs
        .lock()
        .unwrap()
        .iter()
        .filter(|(level, ..)| level == "error")
        .cloned()
        .collect();
    assert_eq!(errors.len(), 1, "{errors:?}");
    assert_eq!(errors[0].2, expired[0]);

    let paths = rig.paths();
    for course in [5, 6] {
        assert!(!touched(&paths, course), "course {course} never started");
    }
    let progress = rig.seen.progress.lock().unwrap().clone();
    for course in [5, 6] {
        assert!(progress.iter().all(|p| p.course != code(course)));
    }
    assert!(
        progress.iter().all(|p| p.phase != "complete"),
        "no course finishes on a dead session"
    );

    // Saved on the way out, and every worker is back: nothing else is asked.
    let manifest: serde_json::Value = serde_json::from_slice(&rig.manifest()).unwrap();
    assert!(manifest.is_object());
    rig.assert_consistent();
    let asked = rig.paths().len();
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(rig.paths().len(), asked);
}

#[test]
fn a_session_that_dies_mid_downloads_starts_no_more_and_leaves_nothing_half_written() {
    let rig = Rig::new(
        "parallel-expiry-downloads",
        Twists {
            seed: 17,
            expire_after_downloads: Some(6),
            ..Twists::default()
        },
    );
    let began = Instant::now();
    rig.engine(4).scrape(&subjects());
    assert!(
        began.elapsed() < Duration::from_secs(5),
        "{:?}",
        began.elapsed()
    );

    assert_eq!(rig.seen.expired.lock().unwrap().len(), 1);
    // Six landed; at most the pool's width were already under way.
    let downloads = rig
        .paths()
        .iter()
        .filter(|p| p.starts_with("/download/"))
        .count();
    assert!(
        downloads <= 6 + crate::sync::downloads::WORKERS,
        "{downloads} downloads"
    );
    rig.assert_consistent();
    let asked = rig.paths().len();
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(rig.paths().len(), asked, "every worker is back");
}

#[test]
fn a_cancel_stops_the_running_courses_and_starts_no_more() {
    let rig = Rig::new(
        "parallel-cancel",
        Twists {
            seed: 11,
            ..Twists::default()
        },
    );
    rig.seen.cancel_after_files.store(4, Ordering::SeqCst);
    let began = Instant::now();
    let started = rig.engine(4).scrape(&subjects());
    let took = began.elapsed();

    assert!(rig.seen.cancel.load(Ordering::SeqCst));
    assert_eq!(started, 4, "only the first four started");
    let paths = rig.paths();
    for course in [5, 6] {
        assert!(!touched(&paths, course), "course {course} never started");
    }
    assert!(
        rig.seen
            .progress
            .lock()
            .unwrap()
            .iter()
            .all(|p| p.phase != "complete"),
        "a cancelled course does not complete"
    );
    // A course stops at its next item, and queued downloads never start:
    // far short of the ~200 requests of a whole run, and well inside a
    // second of fake latency.
    assert!(paths.len() < 120, "{} requests", paths.len());
    assert!(took < Duration::from_secs(5), "{took:?}");
    let manifest: serde_json::Value = serde_json::from_slice(&rig.manifest()).unwrap();
    assert!(manifest.is_object());
    rig.assert_consistent();
}

#[test]
fn a_course_that_panics_costs_only_itself() {
    let reference = Rig::new("parallel-panic-ref", Twists::default());
    reference.engine(1).scrape(&subjects());

    let rig = Rig::new(
        "parallel-panic",
        Twists {
            seed: 5,
            ..Twists::default()
        },
    );
    let started = rig
        .engine(4)
        .with_course_hook(|c| {
            if c.id == 2 {
                panic!("injected");
            }
        })
        .scrape(&subjects());

    assert_eq!(started, COURSES as usize);
    let errors: Vec<_> = rig
        .seen
        .logs
        .lock()
        .unwrap()
        .iter()
        .filter(|(level, ..)| level == "error")
        .cloned()
        .collect();
    assert_eq!(errors.len(), 1, "{errors:?}");
    assert_eq!(errors[0].1, code(2));
    assert!(errors[0].2.contains("injected"), "{errors:?}");

    let others = |tree: std::collections::BTreeMap<String, Vec<u8>>| {
        tree.into_iter()
            .filter(|(rel, _)| !rel.starts_with(&format!("{}/", code(2))))
            .collect::<Vec<_>>()
    };
    assert_eq!(others(reference.tree()), others(rig.tree()));
    let mut per_course = rig.per_course_sorted();
    let mut expected = reference.per_course_sorted();
    per_course.remove(&2);
    expected.remove(&2);
    assert_eq!(per_course, expected);
    let completed: Vec<String> = rig
        .seen
        .progress
        .lock()
        .unwrap()
        .iter()
        .filter(|p| p.phase == "complete")
        .map(|p| p.course.clone())
        .collect();
    assert_eq!(
        completed.len(),
        COURSES as usize,
        "the failed course completes too"
    );
}

#[test]
fn phases_keep_their_counts_and_the_subject_count_never_goes_back() {
    let rig = Rig::new(
        "parallel-progress",
        Twists {
            seed: 13,
            ..Twists::default()
        },
    );
    rig.engine(4).scrape(&subjects());

    let progress = rig.seen.progress.lock().unwrap().clone();
    assert!(progress.len() > COURSES as usize);
    // Modules count their items: each course's run of `modules` events climbs
    // to its own total, whatever the other courses are doing.
    for course in 1..=COURSES {
        let modules: Vec<(usize, usize)> = progress
            .iter()
            .filter(|p| p.course == code(course) && p.phase == "modules" && p.total > 0)
            .map(|p| (p.done, p.total))
            .collect();
        assert!(
            !modules.is_empty(),
            "{} counted no module items",
            code(course)
        );
        assert!(modules.iter().all(|&(_, total)| total == modules[0].1));
        assert_eq!(
            modules.iter().map(|&(done, _)| done).collect::<Vec<_>>(),
            (1..=modules.len()).collect::<Vec<_>>()
        );
    }
    // A completion is no count of its own.
    assert!(progress
        .iter()
        .filter(|p| p.phase == "complete")
        .all(|p| p.done == 0 && p.total == 0));

    let counts = rig.seen.subjects.lock().unwrap().clone();
    let total = COURSES as usize;
    assert_eq!(
        counts,
        (0..=total).map(|done| (done, total)).collect::<Vec<_>>()
    );
    // One completion per course, each before the count it raised.
    let completed: Vec<&str> = progress
        .iter()
        .filter(|p| p.phase == "complete")
        .map(|p| p.course.as_str())
        .collect();
    assert_eq!(completed.len(), total);
    // Courses overlapped: another course's phase arrives between one
    // course's first event and its completion.
    let first = &progress[0].course;
    let done_at = progress
        .iter()
        .position(|p| &p.course == first && p.phase == "complete")
        .unwrap();
    assert!(progress[..done_at].iter().any(|p| &p.course != first));
}

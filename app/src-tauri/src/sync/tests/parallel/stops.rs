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
    let asked = rig.paths().len();
    std::thread::sleep(Duration::from_millis(100));
    assert_eq!(rig.paths().len(), asked);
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
    // A course stops at its next item: far short of the ~110 requests of a
    // whole run, and well inside a second of fake latency.
    assert!(paths.len() < 60, "{} requests", paths.len());
    assert!(took < Duration::from_secs(5), "{took:?}");
    let manifest: serde_json::Value = serde_json::from_slice(&rig.manifest()).unwrap();
    assert!(manifest.is_object());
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
    let mut per_course = rig.per_course();
    let mut expected = reference.per_course();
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
fn the_course_count_never_goes_back_and_ends_at_the_total() {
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
    assert!(progress.iter().all(|p| p.total == COURSES as usize));
    for pair in progress.windows(2) {
        assert!(
            pair[0].done <= pair[1].done,
            "{:?} then {:?}",
            pair[0],
            pair[1]
        );
    }
    assert_eq!(progress.last().unwrap().done, COURSES as usize);
    let complete: Vec<usize> = progress
        .iter()
        .filter(|p| p.phase == "complete")
        .map(|p| p.done)
        .collect();
    assert_eq!(complete, (1..=COURSES as usize).collect::<Vec<_>>());
    // Courses overlapped: another course's phase arrives between one
    // course's first event and its completion.
    let first = &progress[0].course;
    let done_at = progress
        .iter()
        .position(|p| &p.course == first && p.phase == "complete")
        .unwrap();
    assert!(progress[..done_at].iter().any(|p| &p.course != first));
}

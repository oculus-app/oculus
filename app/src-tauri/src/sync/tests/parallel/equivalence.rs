//! Four courses at once leave the same library, records and per-course
//! events as one at a time.

use std::collections::BTreeMap;

use super::{subjects, Rig, Twists, COURSES};

struct Outcome {
    tree: BTreeMap<String, Vec<u8>>,
    manifest: Vec<u8>,
    file_paths: Vec<u8>,
    files: Vec<String>,
    /// Each course's events in arrival order.
    per_course: BTreeMap<i64, Vec<String>>,
    /// The same, sorted.
    per_course_sorted: BTreeMap<i64, Vec<String>>,
}

fn run(name: &str, workers: usize, twists: Twists) -> (Rig, Outcome) {
    let rig = Rig::new(name, twists);
    let started = rig.engine(workers).scrape(&subjects());
    assert_eq!(started, COURSES as usize);
    assert!(
        rig.unexpected.lock().unwrap().is_empty(),
        "{:?}",
        rig.unexpected.lock().unwrap()
    );
    let mut files: Vec<String> = rig
        .seen
        .files
        .lock()
        .unwrap()
        .iter()
        .map(|f| serde_json::to_string(f).unwrap())
        .collect();
    files.sort();
    let outcome = Outcome {
        tree: rig.tree(),
        manifest: rig.manifest(),
        file_paths: rig.file_paths(),
        files,
        per_course: rig.per_course(),
        per_course_sorted: rig.per_course_sorted(),
    };
    (rig, outcome)
}

fn assert_same(one: &Outcome, many: &Outcome, label: &str) {
    assert_eq!(
        one.tree.keys().collect::<Vec<_>>(),
        many.tree.keys().collect::<Vec<_>>(),
        "{label}: the same files"
    );
    for (rel, bytes) in &one.tree {
        assert!(bytes == &many.tree[rel], "{label}: {rel} differs");
    }
    assert_eq!(
        String::from_utf8_lossy(&one.manifest),
        String::from_utf8_lossy(&many.manifest),
        "{label}: file-manifest.json"
    );
    assert_eq!(
        String::from_utf8_lossy(&one.file_paths),
        String::from_utf8_lossy(&many.file_paths),
        "{label}: file-paths.json"
    );
    assert_eq!(one.files, many.files, "{label}: the file events");
    assert_eq!(
        one.per_course_sorted, many.per_course_sorted,
        "{label}: each course's events"
    );
}

/// Every announced download ends in its file or its failure.
fn assert_starts_end(outcome: &Outcome) {
    for (course, events) in &outcome.per_course {
        for (i, event) in events.iter().enumerate() {
            let Some(path) = event.strip_prefix("start ") else {
                continue;
            };
            let ended = events[i + 1..].iter().any(|e| {
                e == &format!("failed {path}")
                    || (!e.starts_with("start ")
                        && serde_json::from_str::<serde_json::Value>(e)
                            .is_ok_and(|v| v["relative_path"] == path))
            });
            assert!(ended, "course {course}: {path} started and never ended");
        }
    }
}

#[test]
fn four_courses_at_once_leave_what_one_at_a_time_leaves() {
    let (one_rig, one) = run("parallel-one", 1, Twists::default());
    assert_starts_end(&one);
    // The fixture exercises what it claims to.
    for course in 1..=COURSES {
        let code = super::code(course);
        for rel in [
            "Course/Files/notes.pdf",
            "Course/Files/deck.pptx",
            "Course/Files/deck.pptx.pdf",
            "Course/Files/marks.csv",
            "Course/Files/marks.csv.md",
            "Course/Pages/page-1.md",
            "Course/home.md",
        ] {
            assert!(
                one.tree.contains_key(&format!("{code}/{rel}")),
                "{code}/{rel}"
            );
        }
        assert!(
            one.tree.contains_key(&format!(
                "{code}/Course/Files/notes-{}.pdf",
                course * 100 + 2
            )),
            "{code}: the second notes.pdf takes its suffixed path"
        );
        assert!(
            one.tree
                .keys()
                .any(|k| k.starts_with(&format!("{code}/Course/Images/"))),
            "{code}: the shared inline image"
        );
    }

    // The hidden listing sends course 4 to Canvas file by file.
    let asked = one_rig.paths();
    assert!(
        asked.contains(&"/api/v1/files/401".to_string()),
        "{asked:?}"
    );
    assert!(
        !asked.contains(&"/api/v1/files/101".to_string()),
        "{asked:?}"
    );

    for seed in 1..=5 {
        let (rig, many) = run(
            &format!("parallel-many-{seed}"),
            4,
            Twists {
                seed,
                ..Twists::default()
            },
        );
        assert_starts_end(&many);
        assert_same(&one, &many, &format!("seed {seed}"));
        let errors: Vec<_> = rig
            .seen
            .logs
            .lock()
            .unwrap()
            .iter()
            .filter(|(level, ..)| level == "error")
            .cloned()
            .collect();
        assert!(errors.is_empty(), "{errors:?}");
    }
}

#[test]
fn a_throttled_answer_in_a_parallel_run_is_waited_out_and_nothing_is_skipped() {
    let (_one_rig, one) = run("parallel-throttle-ref", 1, Twists::default());
    let throttle_once = vec![
        "/api/v1/courses/2/pages/page-1".to_string(),
        "/api/v1/files/301/public_url".to_string(),
        "/download/502".to_string(),
        "/api/v1/courses/6/modules?include[]=items&per_page=100".to_string(),
    ];
    let (rig, many) = run(
        "parallel-throttle",
        4,
        Twists {
            seed: 7,
            throttle_once: throttle_once.clone(),
            ..Twists::default()
        },
    );
    assert_same(&one, &many, "throttled");
    let paths = rig.paths();
    for path in &throttle_once {
        assert_eq!(
            paths.iter().filter(|p| *p == path).count(),
            2,
            "{path} is answered on its retry: {paths:?}"
        );
    }
}

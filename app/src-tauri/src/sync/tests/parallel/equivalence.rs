//! Four courses at once, their files on the download pool and their module
//! items prefetched, leave the same library, records and events as one
//! course at a time with every request made in turn.

use std::collections::BTreeMap;

use super::{code, subjects, Rig, Twists, COURSES};
use crate::sync::Engine;

pub(super) struct Outcome {
    pub tree: BTreeMap<String, Vec<u8>>,
    pub manifest: Vec<u8>,
    file_paths: Vec<u8>,
    files: Vec<String>,
    /// Each course's events in arrival order.
    per_course: BTreeMap<i64, Vec<String>>,
    /// The same, sorted.
    per_course_sorted: BTreeMap<i64, Vec<String>>,
}

pub(super) fn run(
    name: &str,
    twists: Twists,
    engine: impl FnOnce(&Rig) -> Engine,
) -> (Rig, Outcome) {
    let rig = Rig::new(name, twists);
    let started = engine(&rig).scrape(&subjects());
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

fn sequential(name: &str) -> (Rig, Outcome) {
    run(name, Twists::default(), Rig::sequential_engine)
}

pub(super) fn assert_same(one: &Outcome, many: &Outcome, label: &str) {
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

/// Every announced download ends in its file or its failure, after it.
pub(super) fn assert_starts_end(outcome: &Outcome) {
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
            let before = events[..i].iter().any(|e| {
                e == &format!("failed {path}")
                    || serde_json::from_str::<serde_json::Value>(e)
                        .is_ok_and(|v| v["relative_path"] == path)
            });
            assert!(!before, "course {course}: {path} ended before it started");
        }
    }
}

pub(super) fn errors(rig: &Rig) -> Vec<(String, String, String)> {
    rig.seen
        .logs
        .lock()
        .unwrap()
        .iter()
        .filter(|(level, ..)| level == "error")
        .cloned()
        .collect()
}

#[test]
fn the_pool_and_prefetch_leave_what_one_request_at_a_time_leaves() {
    let (one_rig, one) = sequential("parallel-one");
    assert_starts_end(&one);
    let asked = one_rig.paths();
    for course in 1..=COURSES {
        let code = code(course);
        // The fixture exercises what it claims to.
        for rel in [
            "Course/Files/notes.pdf",
            "Course/Files/deck.pptx",
            "Course/Files/deck.pptx.pdf",
            "Course/Files/marks.csv",
            "Course/Files/marks.csv.md",
            "Course/Pages/page-1.md",
            "Course/Pages/page-10.md",
            "Course/Pages/home.md",
            "Course/home.md",
        ] {
            assert!(
                one.tree.contains_key(&format!("{code}/{rel}")),
                "{code}/{rel}"
            );
        }
        let notes = |rel: &str| one.tree[&format!("{code}/Course/Files/{rel}")].clone();
        assert_eq!(notes("notes.pdf"), super::pdf(course * 100 + 1));
        assert_eq!(
            notes(&format!("notes-{}.pdf", course * 100 + 2)),
            super::pdf(course * 100 + 2),
            "{code}: the second notes.pdf takes its suffixed path"
        );
        for missing in ["broken.pdf", "locked.pdf", "huge.pdf"] {
            assert!(!one
                .tree
                .contains_key(&format!("{code}/Course/Files/{missing}")));
        }
        let toc =
            String::from_utf8(one.tree[&format!("{code}/Course/Modules/01-week-1.md")].clone())
                .unwrap();
        assert!(toc.contains("- Broken _(file)_"), "{toc}");
        assert!(toc.contains("- Locked _(file)_"), "{toc}");
        assert!(toc.contains("- [Notes](../Files/notes.pdf)"), "{toc}");
        let week2 =
            String::from_utf8(one.tree[&format!("{code}/Course/Modules/02-week-2.md")].clone())
                .unwrap();
        assert!(week2.contains("- Huge _(file)_"), "{week2}");
        assert!(week2.contains("- Notes again _(file)_"), "{week2}");

        // Ten pages share one image: one download, and one description
        // where the listing does not hold it.
        let img = course * 100 + 9;
        assert_eq!(
            asked
                .iter()
                .filter(|p| **p == format!("/download/{img}"))
                .count(),
            1
        );
        assert!(one
            .tree
            .contains_key(&format!("{code}/Course/Images/{img}.png")));
        let page2 =
            String::from_utf8(one.tree[&format!("{code}/Course/Pages/page-2.md")].clone()).unwrap();
        assert!(
            page2.contains(&format!(
                "/courses/{course}/files/{}/preview",
                course * 100 + 13
            )),
            "a failed image keeps its remote link: {page2}"
        );
        assert!(page2.contains(&format!("../Images/{img}.png")), "{page2}");
        let broken = format!("courses/{code}/Course/Files/broken.pdf");
        let events = &one.per_course[&course];
        assert!(events.contains(&format!("start {broken}")));
        assert!(events.contains(&format!("failed {broken}")));
    }
    // The hidden listing sends course 4 to Canvas file by file: 401 for its
    // description, then again when the second notes.pdf asks for its path.
    assert_eq!(one_rig.asked("/api/v1/files/405"), 1);
    assert_eq!(one_rig.asked("/api/v1/files/401"), 2);
    assert_eq!(one_rig.asked("/api/v1/courses/4/files/409"), 1);
    assert_eq!(one_rig.asked("/api/v1/files/101"), 0);

    for seed in 1..=5 {
        let twists = Twists {
            seed,
            ..Twists::default()
        };
        let (rig, many) = run(&format!("parallel-many-{seed}"), twists, |rig| {
            rig.engine(4)
        });
        assert_starts_end(&many);
        assert_same(&one, &many, &format!("seed {seed}"));
        assert!(errors(&rig).is_empty(), "{:?}", errors(&rig));
        // Prefetched requests are the walk's own: nothing it skips is asked
        // for, and nothing twice.
        let mut sorted_one = one_rig.paths();
        let mut sorted_many = rig.paths();
        sorted_one.sort();
        sorted_many.sort();
        assert_eq!(sorted_one, sorted_many, "seed {seed}: the same requests");
        for course in 1..=COURSES {
            assert_eq!(
                rig.asked(&format!("/api/v1/courses/{course}/pages/home")),
                0
            );
        }
    }

    // A narrow pool and no prefetch leave the same library too.
    let (_rig, narrow) = run(
        "parallel-narrow",
        Twists {
            seed: 9,
            ..Twists::default()
        },
        |rig| {
            rig.engine(2)
                .with_download_workers(1)
                .with_prefetch_workers(0)
        },
    );
    assert_starts_end(&narrow);
    assert_same(&one, &narrow, "one download worker");
}

#[test]
fn a_prefetch_that_meets_a_5xx_leaves_the_page_to_the_walk() {
    let (_one_rig, one) = sequential("parallel-flaky-ref");
    let flaky = "/api/v1/courses/1/pages/page-2".to_string();
    let (rig, many) = run(
        "parallel-flaky",
        Twists {
            seed: 3,
            fail_thrice: vec![flaky.clone()],
            ..Twists::default()
        },
        |rig| rig.engine(4),
    );
    assert_same(&one, &many, "a failed prefetch");
    assert_eq!(
        rig.asked(&flaky),
        4,
        "three answers of 500 to the prefetch, then the walk's own"
    );
}

#[test]
fn a_throttled_answer_in_a_parallel_run_is_waited_out_and_nothing_is_skipped() {
    let (_one_rig, one) = sequential("parallel-throttle-ref");
    let throttle_once = vec![
        "/api/v1/courses/2/pages/page-1".to_string(),
        "/api/v1/files/301/public_url".to_string(),
        "/api/v1/files/405".to_string(),
        "/download/502".to_string(),
        "/api/v1/courses/6/modules?include[]=items&per_page=100".to_string(),
    ];
    let (rig, many) = run(
        "parallel-throttle",
        Twists {
            seed: 7,
            throttle_once: throttle_once.clone(),
            ..Twists::default()
        },
        |rig| rig.engine(4),
    );
    assert_same(&one, &many, "throttled");
    for path in &throttle_once {
        assert_eq!(rig.asked(path), 2, "{path} is answered on its retry");
    }
}

#[test]
fn a_shared_image_whose_first_download_fails_is_tried_again_by_the_next_page() {
    // Course 1's banner fails its first download (three answers of 500), so
    // page 1 keeps the remote link and page 2 downloads it again. The pages
    // after page 1 are walked while that first download is still retrying.
    let banner = "/download/109".to_string();
    let twists = |seed| Twists {
        seed,
        fail_thrice: vec![banner.clone()],
        ..Twists::default()
    };
    let (one_rig, one) = run("parallel-banner-ref", twists(0), Rig::sequential_engine);
    let page = |outcome: &Outcome, n: usize| {
        String::from_utf8(outcome.tree[&format!("{}/Course/Pages/page-{n}.md", code(1))].clone())
            .unwrap()
    };
    assert!(page(&one, 1).contains("/courses/1/files/109/preview"));
    for n in 2..=10 {
        assert!(page(&one, n).contains("../Images/109.png"), "page {n}");
    }
    assert_eq!(one_rig.asked(&banner), 4);
    let mut sorted_one = one_rig.paths();
    sorted_one.sort();
    for seed in 1..=3 {
        let (rig, many) = run(&format!("parallel-banner-{seed}"), twists(seed), |rig| {
            rig.engine(4)
        });
        assert_same(&one, &many, &format!("seed {seed}"));
        let mut sorted_many = rig.paths();
        sorted_many.sort();
        assert_eq!(sorted_one, sorted_many, "seed {seed}: the same requests");
    }
}

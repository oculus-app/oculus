//! A thread file names no classmate: students are numbered per thread,
//! staff keep their names, and the student's own posts read `You`.

use super::threads::{thread_md, thread_version, Board};
use serde_json::{json, Value};

fn roster() -> Value {
    json!([
        {"id": 1, "name": "Ada Lovelace", "course_role": "student", "role": "user"},
        {"id": 2, "name": "Bo Tutor", "course_role": "staff", "role": "user"},
        {"id": 3, "name": "Cy Classmate", "course_role": "student", "role": "user"},
        {"id": 4, "name": "Di Me", "course_role": "student", "role": "user"},
        {"id": 5, "name": "Eve Mentor", "course_role": "mentor", "role": "user"}
    ])
}

fn thread() -> Value {
    json!({"thread": {
        "id": 77, "number": 3, "type": "post", "title": "Recursion help",
        "category": "General", "subcategory": "", "subsubcategory": "",
        "created_at": "2026-10-01T09:30:00+10:00", "document": "How?",
        "user_id": 3, "is_anonymous": false,
        "answers": [
            {"user_id": 2, "document": "Base case first.", "created_at": "2026-10-01T10:00:00+10:00",
             "comments": [
                {"user_id": 3, "document": "Thanks!", "created_at": "2026-10-01T10:05:00+10:00"},
                {"user_id": 1, "document": "Same question", "created_at": "2026-10-01T10:06:00+10:00"}
             ]}
        ],
        "comments": [
            {"user_id": 4, "document": "Mine too", "created_at": "2026-10-01T11:00:00+10:00"},
            {"user_id": 1, "document": "Solved", "created_at": "2026-10-01T11:30:00+10:00"},
            {"user_id": 5, "document": "See the notes", "created_at": "2026-10-01T12:00:00+10:00"},
            {"user_id": 9, "is_anonymous": true, "document": "Hidden", "created_at": "2026-10-01T12:30:00+10:00"},
            {"user": {"id": 6, "name": "Fay Embedded"}, "document": "Embedded", "created_at": "2026-10-01T13:00:00+10:00"}
        ]
    }, "users": roster()})
}

fn render(me: Option<i64>) -> String {
    let cats = vec!["General".to_string()];
    let board = Board {
        region: Some("au"),
        course_id: 1,
        categories: &cats,
        me,
    };
    thread_md(&json!({"id": 77}), &thread(), &board)
}

#[test]
fn no_classmate_name_reaches_the_file() {
    let md = render(Some(4));
    for name in ["Ada", "Cy Classmate", "Di Me", "Fay"] {
        assert!(!md.contains(name), "{name} leaked:\n{md}");
    }
}

#[test]
fn students_are_numbered_by_first_appearance_and_keep_their_number() {
    let md = render(Some(4));
    // The author first, then replies in the order they are rendered.
    assert!(md.contains("**By:** Student 1 · 2026-10-01 09:30"), "{md}");
    assert!(md.contains("> **Student 1** · 2026-10-01 10:05"), "{md}");
    assert!(md.contains("> **Student 2** · 2026-10-01 10:06"), "{md}");
    assert!(md.contains("**Student 2** · 2026-10-01 11:30"), "{md}");
    assert!(md.contains("**Student 3** · 2026-10-01 13:00"), "{md}");
}

#[test]
fn staff_keep_their_names_and_the_student_reads_you() {
    let md = render(Some(4));
    assert!(md.contains("**Bo Tutor (staff)** (answer)"), "{md}");
    assert!(md.contains("**Eve Mentor (staff)**"), "{md}");
    assert!(md.contains("**You** · 2026-10-01 11:00"), "{md}");
    assert!(md.contains("**Anonymous** · 2026-10-01 12:30"), "{md}");
}

#[test]
fn without_the_students_own_id_their_posts_are_a_classmates() {
    let md = render(None);
    assert!(md.contains("**Student 3** · 2026-10-01 11:00"), "{md}");
    assert!(!md.contains("You"), "{md}");
}

#[test]
fn a_role_on_the_site_or_in_any_case_marks_staff() {
    let mut detail = thread();
    detail["users"] = json!([{"id": 3, "name": "Cy Admin", "role": "ADMIN"}]);
    let cats = vec![];
    let board = Board {
        region: None,
        course_id: 1,
        categories: &cats,
        me: None,
    };
    let md = thread_md(&json!({"id": 77}), &detail, &board);
    assert!(md.contains("**By:** Cy Admin (staff)"), "{md}");

    detail["users"] = json!([{"id": 3, "course_role": "tutor"}]);
    let md = thread_md(&json!({"id": 77}), &detail, &board);
    assert!(md.contains("**By:** Staff ·"), "{md}");
}

#[test]
fn the_version_moves_with_what_the_file_shows() {
    let cats = vec!["General".to_string()];
    let board = |me| Board {
        region: Some("au"),
        course_id: 1,
        categories: &cats,
        me,
    };
    let listing = json!({"id": 77, "updated_at": "2026-10-01T09:30:00+10:00", "reply_count": 2,
                         "is_answered": false, "is_staff_answered": false, "category": "General"});
    let base = thread_version(&listing, &board(None)).unwrap();
    assert_eq!(thread_version(&listing, &board(None)).unwrap(), base);
    for (key, value) in [
        ("updated_at", json!("2026-10-02T09:30:00+10:00")),
        ("reply_count", json!(3)),
        ("is_answered", json!(true)),
        ("category", json!("Other")),
    ] {
        let mut changed = listing.clone();
        changed[key] = value;
        assert_ne!(
            thread_version(&changed, &board(None)).unwrap(),
            base,
            "{key}"
        );
    }
    assert_ne!(thread_version(&listing, &board(Some(4))).unwrap(), base);
    let mut undated = listing.clone();
    undated["updated_at"] = Value::Null;
    assert_eq!(thread_version(&undated, &board(None)), None);
}

//! Each course's Ed course for the fixture: a board of five threads with a
//! reply each, and two lessons of a text slide and a PDF slide, the PDFs on a
//! loopback server. Ed course `ED_BASE + k` backs Canvas course `k`.

use serde_json::{json, Value};

use super::{reply, COURSES};
use crate::test_support::{FakeServer, Reply};

const ED_BASE: i64 = 1000;
const THREADS: i64 = 5;

pub(super) fn ed_course(course: i64) -> i64 {
    ED_BASE + course
}

/// The Canvas course an Ed path is about.
pub(super) fn course_of(path: &str) -> Option<i64> {
    let digits = |s: &str| -> Option<i64> {
        s.split(|c: char| !c.is_ascii_digit())
            .next()
            .and_then(|n| n.parse().ok())
    };
    let (rest, per) = [
        ("/api/courses/", 1),
        ("/api/lessons/", 10),
        ("/api/threads/", 100),
    ]
    .into_iter()
    .find_map(|(prefix, per)| Some((path.strip_prefix(prefix)?, per)))?;
    Some(digits(rest)? / per - ED_BASE)
}

/// `ed-courses.json`: each Canvas course's Ed course, as a launch names it.
pub(super) fn launched() -> Value {
    (1..=COURSES)
        .map(|k| (k.to_string(), json!(ed_course(k))))
        .collect::<serde_json::Map<_, _>>()
        .into()
}

/// The PDF slides' host.
pub(super) fn slide_server() -> FakeServer {
    FakeServer::start_concurrent(|hit| {
        let id = hit
            .url
            .trim_start_matches("/slides/")
            .trim_end_matches(".pdf");
        Reply::bytes(format!("%PDF-1.4 slide {id}").into_bytes())
            .with_header("content-type", "application/pdf")
    })
}

fn users() -> Value {
    json!([{"id": 1, "name": "Ada", "role": "student"}, {"id": 2, "name": "Bo", "role": "tutor"}])
}

fn thread(id: i64) -> Value {
    json!({
        "id": id, "number": id % 100, "type": "question", "title": format!("Question {id}"),
        "category": "General", "subcategory": "", "subsubcategory": "",
        "content": format!("<document version=\"2.0\"><paragraph>Asked in {id}</paragraph></document>"),
        "document": format!("Asked in {id}"),
        "created_at": "2026-03-03T10:00:00+11:00", "updated_at": "2026-03-04T10:00:00+11:00",
        "is_anonymous": false, "anonymous_id": 0, "is_answered": true,
        "is_staff_answered": true, "reply_count": 1, "user_id": 1, "view_count": 3,
    })
}

/// Ed's answer for `path`, or `None` for one it does not serve.
pub(super) fn serve(path: &str, slides: &str) -> Option<(Value, Vec<u8>)> {
    let body = if path == "/api/renew_token" {
        json!({})
    } else if path == "/api/user" {
        let courses: Vec<Value> = (1..=COURSES)
            .map(|k| {
                json!({"course": {"id": ed_course(k), "code": format!("C{k}"),
                                       "year": "2026", "session": "S1"}})
            })
            .collect();
        json!({"user": {"name": "Ada"}, "courses": courses})
    } else {
        let ed = ed_course(course_of(path)?);
        if path.starts_with(&format!("/api/courses/{ed}/threads?")) {
            let threads: Vec<Value> = (1..=THREADS).map(|n| thread(ed * 100 + n)).collect();
            json!({"sort_key": "", "threads": threads, "users": users()})
        } else if path == format!("/api/courses/{ed}/lessons") {
            let lesson = |n: i64, title: &str| json!({"id": ed * 10 + n, "title": title, "module_id": 1, "index": n});
            json!({"modules": [{"id": 1, "name": "Week 1"}],
                   "lessons": [lesson(1, "Intro"), lesson(2, "Recap")]})
        } else if let Some(id) = path.strip_prefix("/api/lessons/") {
            let id: i64 = id.parse().ok()?;
            json!({"lesson": {"id": id, "title": format!("Lesson {id}"), "slides": [
                {"id": id * 10 + 1, "type": "document", "title": "Welcome", "index": 1,
                 "content": format!("<document version=\"2.0\"><paragraph>Hello {id}</paragraph></document>")},
                {"id": id * 10 + 2, "type": "pdf", "title": "Deck", "index": 2,
                 "file_url": format!("{slides}/slides/{}.pdf", id * 10 + 2)}
            ]}})
        } else {
            let id: i64 = path.strip_prefix("/api/threads/")?.parse().ok()?;
            let mut t = thread(id);
            t["answers"] = json!([{"user_id": 2, "document": format!("Answer to {id}"),
                                   "is_endorsed": true, "created_at": "2026-03-05T09:00:00+11:00",
                                   "comments": []}]);
            t["comments"] = json!([]);
            json!({"thread": t, "users": users()})
        }
    };
    Some(reply(
        200,
        &[("content-type", "application/json")],
        &serde_json::to_vec(&body).unwrap(),
    ))
}

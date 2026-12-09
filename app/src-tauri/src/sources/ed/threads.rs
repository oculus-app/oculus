//! Listing a board's threads and rendering one to Markdown with front matter.

use super::front::{front_matter, text_or_null};
use super::names::Names;
use super::palette::category_color;
use super::render::{content_md, fmt_ts, render_reply};
use super::{Ed, MAX_THREADS};

use serde_json::json;

/// A board's listing: its threads, newest first, and the users its pages name.
pub struct ThreadList {
    pub threads: Vec<serde_json::Value>,
    /// Every page's top-level `users`, which a thread's `user_id` points into.
    pub users: Vec<serde_json::Value>,
}

impl Ed {
    /// Every thread on a course's board, newest first (list entries only —
    /// no replies; those come with [`Ed::thread_detail`]).
    pub fn threads(&self, course_id: i64) -> Result<ThreadList, String> {
        let mut out = ThreadList {
            threads: Vec::new(),
            users: Vec::new(),
        };
        loop {
            let mut batch = self.get(&format!(
                "/courses/{course_id}/threads?limit=100&offset={}&sort=new",
                out.threads.len()
            ))?;
            if let Some(users) = batch["users"].as_array_mut() {
                out.users.append(users);
            }
            let Some(threads) = batch["threads"].as_array() else {
                break;
            };
            let n = threads.len();
            out.threads.extend(threads.iter().cloned());
            if n < 100 || out.threads.len() >= MAX_THREADS {
                break;
            }
        }
        Ok(out)
    }

    /// One thread with its replies, shared by the renderer and source dates.
    pub fn thread_detail(&self, listing: &serde_json::Value) -> Result<serde_json::Value, String> {
        let id = listing["id"].as_i64().ok_or("thread without id")?;
        self.get(&format!("/threads/{id}"))
    }
}

/// The detail of a thread the listing proves has no replies, built from the
/// listing alone: Ed's detail is the listing's thread plus its replies, and
/// its `users`. `None` when anything the renderer reads is missing or odd.
pub fn detail_from_listing(
    listing: &serde_json::Value,
    users: &[serde_json::Value],
) -> Option<serde_json::Value> {
    let thread = listing.as_object()?;
    if listing["reply_count"].as_i64() != Some(0) {
        return None;
    }
    let no_replies = ["answers", "comments"].iter().all(|k| {
        thread
            .get(*k)
            .is_none_or(|v| v.as_array().is_some_and(Vec::is_empty))
    });
    let text = |k: &str| listing[k].as_str().is_some_and(|s| !s.trim().is_empty());
    let has_body = text("content") || text("document");
    let complete = ["id", "number"].iter().all(|k| listing[*k].is_i64())
        && [
            "title",
            "type",
            "created_at",
            "category",
            "subcategory",
            "subsubcategory",
        ]
        .iter()
        .all(|k| listing[*k].is_string())
        && listing["is_anonymous"].is_boolean()
        && (listing["type"] != "question"
            || (listing["is_answered"].is_boolean() && listing["is_staff_answered"].is_boolean()));
    if !no_replies || !has_body || !complete {
        return None;
    }
    // The author, as `Names::author` finds them.
    let author = match listing["user_id"].as_i64() {
        Some(id) => users
            .iter()
            .find(|u| u["id"].as_i64() == Some(id) && u["name"].is_string()),
        None => None,
    };
    let named = listing["is_anonymous"] == true || listing["user"]["name"].is_string();
    if !named && author.is_none() {
        return None;
    }
    let mut thread = thread.clone();
    thread.insert("answers".into(), json!([]));
    thread.insert("comments".into(), json!([]));
    Some(json!({ "thread": thread, "users": author.into_iter().collect::<Vec<_>>() }))
}

/// What a thread's file needs beyond the thread itself.
pub struct Board<'a> {
    /// Ed's web region; no links while it is unknown.
    pub region: Option<&'a str>,
    pub course_id: i64,
    /// The course's top-level categories in Ed's order, for their colours.
    pub categories: &'a [String],
    /// The student's own Ed user id, whose posts read `You`; `None` when
    /// unknown, and they read as a classmate's would.
    pub me: Option<i64>,
}

/// What `thread_md` writes changed shape; bump it whenever its output does,
/// so every thread kept by [`thread_version`] is written again once.
const THREAD_FORMAT: u32 = 2;

/// The version of a listing entry's file: Ed's `updated_at` with the reply
/// count and answered state (cheap guards in case a reply leaves
/// `updated_at` alone), and everything else on the board the file shows. A
/// file whose recorded version matches is current, so its detail is not
/// fetched again. `None` without an `updated_at`, which is fetched every
/// sync.
pub fn thread_version(listing: &serde_json::Value, board: &Board) -> Option<String> {
    let updated = listing["updated_at"].as_str().filter(|s| !s.is_empty())?;
    let color = listing["category"]
        .as_str()
        .and_then(|c| category_color(board.categories, c));
    Some(
        json!([
            THREAD_FORMAT,
            updated,
            listing["reply_count"],
            listing["is_answered"],
            listing["is_staff_answered"],
            board.region,
            color,
            board.me,
        ])
        .to_string(),
    )
}

/// The web app's page for a thread in Ed's `region`.
pub fn thread_url(region: &str, course_id: i64, thread_id: i64) -> String {
    format!("https://edstem.org/{region}/courses/{course_id}/discussion/{thread_id}")
}

/// A thread's front matter, then its Markdown: title, a meta line, the post
/// and its replies, every author named as `Names` allows. `detail` is
/// `/threads/<id>`'s answer, `listing` the board's entry, which stands in for
/// a detail without a thread.
pub fn thread_md(listing: &serde_json::Value, detail: &serde_json::Value, board: &Board) -> String {
    let thread = if detail["thread"].is_object() {
        &detail["thread"]
    } else {
        listing
    };

    // The roster may sit at either level; comments may embed their author.
    let mut names = Names::new(board.me);
    for list in [&detail["users"], &detail["thread"]["users"]] {
        for u in list.as_array().into_iter().flatten() {
            names.learn(u);
        }
    }
    if listing["user"].is_object() {
        names.learn(&listing["user"]);
    }

    let title = thread["title"]
        .as_str()
        .or(listing["title"].as_str())
        .unwrap_or("Thread");
    let mut md = format!("# {title}\n\n");

    let mut meta = Vec::new();
    if let Some(n) = thread["number"].as_i64() {
        meta.push(format!("#{n}"));
    }
    let kind = thread["type"].as_str().unwrap_or("");
    if !kind.is_empty() {
        meta.push(kind.to_string());
    }
    // Surfaced so the board view can badge questions.
    let answered = (kind == "question").then(|| {
        [thread, listing].iter().any(|t| {
            t["is_answered"].as_bool().unwrap_or(false)
                || t["is_staff_answered"].as_bool().unwrap_or(false)
        })
    });
    if let Some(answered) = answered {
        meta.push(if answered { "resolved" } else { "unresolved" }.to_string());
    }
    let category = [
        thread["category"].as_str(),
        thread["subcategory"].as_str(),
        thread["subsubcategory"].as_str(),
    ]
    .into_iter()
    .flatten()
    .filter(|s| !s.is_empty())
    .collect::<Vec<_>>()
    .join(" / ");
    if !category.is_empty() {
        meta.push(category);
    }
    md.push_str(&format!("**{}**  \n", meta.join(" · ")));
    md.push_str(&format!(
        "**By:** {} · {}",
        names.author(thread),
        fmt_ts(thread["created_at"].as_str().unwrap_or(""))
    ));
    let id = thread["id"].as_i64().or(listing["id"].as_i64());
    if let (Some(region), Some(id)) = (board.region, id) {
        md.push_str(&format!(
            "  \n[Open in Ed]({})",
            thread_url(region, board.course_id, id)
        ));
    }
    md.push_str("\n\n---\n\n");

    md.push_str(&content_md(thread));
    md.push('\n');

    let mut replies = String::new();
    for a in thread["answers"].as_array().into_iter().flatten() {
        render_reply(a, &mut names, true, 0, &mut replies);
    }
    for c in thread["comments"].as_array().into_iter().flatten() {
        render_reply(c, &mut names, false, 0, &mut replies);
    }
    if !replies.is_empty() {
        md.push_str("\n## Replies\n");
        md.push_str(&replies);
    }

    let front = thread_front(thread, listing, answered, board);
    front + crate::pages::md::collapse_blank_lines(&md).trim() + "\n"
}

/// The front matter: the thread's ids, kind, answered state (only for a
/// question, as the meta line's resolved/unresolved), category path and
/// colour, and its page in Ed.
fn thread_front(
    thread: &serde_json::Value,
    listing: &serde_json::Value,
    answered: Option<bool>,
    board: &Board,
) -> String {
    let id = thread["id"].as_i64().or(listing["id"].as_i64());
    let category = thread["category"].as_str().filter(|s| !s.is_empty());
    let color = category.and_then(|c| category_color(board.categories, c));
    let url = board
        .region
        .zip(id)
        .map(|(region, id)| thread_url(region, board.course_id, id));
    front_matter(&[
        ("ed_thread_id", json!(id)),
        ("number", json!(thread["number"].as_i64())),
        ("type", text_or_null(&thread["type"])),
        ("answered", json!(answered)),
        ("category", json!(category)),
        ("subcategory", text_or_null(&thread["subcategory"])),
        ("subsubcategory", text_or_null(&thread["subsubcategory"])),
        ("category_color", json!(color)),
        ("url", json!(url)),
    ])
}

//! The modules listing names every module file and page before any is
//! fetched, so their Canvas requests are sent ahead of the walk on a few
//! threads. The walk still makes every decision in its own order: it takes
//! each answer as it reaches the item, waits for one in flight, and asks
//! Canvas itself for one never started, or answered 5xx or not at all.

use std::collections::{HashMap, HashSet, VecDeque};
use std::sync::{Condvar, Mutex};

use crate::providers::ratelimit::hold;
use crate::sources::canvas::Res;
use crate::sync::render::items_of;
use crate::sync::{trace, CourseCtx, Engine, Subject};

/// Prefetch threads per course. The governor holds Canvas to eight requests
/// in flight for the whole process, so eight lets one course fill it alone
/// while the governor shares it out when several courses prefetch at once.
pub(in crate::sync) const PREFETCH_WORKERS: usize = 8;

/// A module item's request: `GET /api/v1/files/<id>` or the page by slug.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub(in crate::sync) enum Key {
    File(i64),
    Page(String),
}

#[derive(Debug)]
enum Slot {
    Queued,
    /// The walk reached it first and asks Canvas itself.
    Taken,
    InFlight,
    Done(Option<Res>),
}

#[derive(Debug)]
struct State {
    order: VecDeque<Key>,
    slots: HashMap<Key, Slot>,
    closed: bool,
}

/// One course's prefetched answers for the modules walk.
#[derive(Debug)]
pub(in crate::sync) struct Prefetch {
    state: Mutex<State>,
    wake: Condvar,
}

impl Prefetch {
    fn new(keys: Vec<Key>) -> Self {
        let slots = keys.iter().map(|k| (k.clone(), Slot::Queued)).collect();
        Prefetch {
            state: Mutex::new(State {
                order: keys.into(),
                slots,
                closed: false,
            }),
            wake: Condvar::new(),
        }
    }

    /// The next key a worker fetches, or `None` once closed or all are out.
    fn next(&self) -> Option<Key> {
        let mut state = hold(&self.state);
        while !state.closed {
            let key = state.order.pop_front()?;
            if let Some(slot @ Slot::Queued) = state.slots.get_mut(&key) {
                *slot = Slot::InFlight;
                return Some(key);
            }
        }
        None
    }

    fn finish(&self, key: Key, answer: Option<Res>) {
        hold(&self.state).slots.insert(key, Slot::Done(answer));
        self.wake.notify_all();
    }

    /// Canvas's answer for `key`, waiting while it is in flight. A 4xx is an
    /// answer (a locked page is a 403 to skip); `None` means the caller sends
    /// the request itself: never started, not prefetched, a 5xx or no answer.
    pub(in crate::sync) fn take(&self, key: &Key) -> Option<Res> {
        let mut state = hold(&self.state);
        loop {
            match state.slots.get_mut(key) {
                None | Some(Slot::Taken) => return None,
                Some(slot @ Slot::Queued) => {
                    *slot = Slot::Taken;
                    return None;
                }
                Some(Slot::InFlight) => {
                    state = self
                        .wake
                        .wait(state)
                        .unwrap_or_else(std::sync::PoisonError::into_inner);
                }
                Some(Slot::Done(_)) => match state.slots.remove(key) {
                    Some(Slot::Done(answer)) => return answer,
                    _ => unreachable!("matched Done above"),
                },
            }
        }
    }

    /// No more keys are handed out; ones in flight still finish.
    fn close(&self) {
        hold(&self.state).closed = true;
    }
}

impl Engine {
    /// Runs `walk` while up to `prefetch_workers` threads fetch the module
    /// items it will ask for, then closes the prefetch and waits for them.
    pub(in crate::sync) fn with_prefetch<T>(
        &self,
        c: &Subject,
        modules: &[serde_json::Value],
        ctx: &mut CourseCtx,
        walk: impl FnOnce(&mut CourseCtx) -> T,
    ) -> T {
        let keys = prefetch_keys(modules, ctx);
        let workers = self.prefetch_workers.min(keys.len());
        if workers == 0 {
            return walk(ctx);
        }
        let prefetch = std::sync::Arc::new(Prefetch::new(keys));
        std::thread::scope(|scope| {
            let trace = trace::active();
            for n in 0..workers {
                let (prefetch, trace) = (&prefetch, trace.clone());
                // A thread the OS refuses leaves its keys to the walk.
                let _ = std::thread::Builder::new()
                    .name(format!("oculus-prefetch-{n}"))
                    .spawn_scoped(scope, move || {
                        let _trace = trace::bind_thread(trace);
                        self.prefetch_worker(c, prefetch);
                    });
            }
            ctx.prefetch = Some(std::sync::Arc::clone(&prefetch));
            let out = walk(ctx);
            ctx.prefetch = None;
            prefetch.close();
            out
        })
    }

    fn prefetch_worker(&self, c: &Subject, prefetch: &Prefetch) {
        /// Settles the key even if the request panics, so the walk never
        /// waits on it for ever.
        struct Settle<'a>(&'a Prefetch, Option<Key>, Option<Res>);
        impl Drop for Settle<'_> {
            fn drop(&mut self) {
                if let Some(key) = self.1.take() {
                    self.0.finish(key, self.2.take());
                }
            }
        }
        while let Some(key) = prefetch.next() {
            let mut settle = Settle(prefetch, Some(key.clone()), None);
            settle.2 = if self.stopped() {
                None
            } else {
                let path = match &key {
                    Key::File(id) => format!("/api/v1/files/{id}"),
                    Key::Page(slug) => format!("/api/v1/courses/{}/pages/{slug}", c.id),
                };
                self.canvas.get(&path).ok().filter(|r| r.status < 500)
            };
        }
    }
}

/// What the walk will ask Canvas for, in its order: each module page not
/// already fetched (nor the front page `scrape_home` holds), and each module
/// file the course's listing does not describe.
fn prefetch_keys(modules: &[serde_json::Value], ctx: &CourseCtx) -> Vec<Key> {
    let front = ctx.front_page.as_ref().map(|(slug, _)| slug.as_str());
    let mut seen = HashSet::new();
    let mut keys = Vec::new();
    for item in modules.iter().flat_map(items_of) {
        let key = match item["type"].as_str() {
            Some("Page") => match item["page_url"].as_str() {
                Some(slug) if !ctx.crawl.seen_pages.contains(slug) && Some(slug) != front => {
                    Key::Page(slug.to_string())
                }
                _ => continue,
            },
            Some("File") => match item["content_id"].as_i64() {
                Some(id)
                    if !ctx.crawl.seen_files.contains(&id.to_string())
                        && ctx.files.get(id).is_none() =>
                {
                    Key::File(id)
                }
                _ => continue,
            },
            _ => continue,
        };
        if seen.insert(key.clone()) {
            keys.push(key);
        }
    }
    keys
}

#[cfg(test)]
mod tests {
    use super::{Key, Prefetch};
    use crate::sources::canvas::Res;

    fn res(body: &str) -> Res {
        Res {
            status: 200,
            body: body.as_bytes().to_vec(),
            content_type: "application/json".into(),
            next: None,
            rate_limit_remaining: None,
            request_cost: None,
        }
    }

    #[test]
    fn the_walk_takes_answers_and_asks_itself_for_what_never_started() {
        let p = Prefetch::new(vec![Key::File(1), Key::Page("a".into()), Key::File(2)]);
        let first = p.next().unwrap();
        assert_eq!(first, Key::File(1));
        p.finish(first, Some(res("{\"id\": 1}")));
        assert_eq!(p.take(&Key::File(1)).unwrap().body, b"{\"id\": 1}");
        assert!(p.take(&Key::File(1)).is_none(), "an answer is taken once");
        assert!(p.take(&Key::Page("a".into())).is_none(), "never started");
        assert_eq!(p.next(), Some(Key::File(2)), "a taken key is skipped");
        p.close();
        assert_eq!(p.next(), None);
    }

    #[test]
    fn the_walk_waits_for_an_answer_in_flight() {
        let p = std::sync::Arc::new(Prefetch::new(vec![Key::File(7)]));
        let key = p.next().unwrap();
        let waiter = {
            let p = std::sync::Arc::clone(&p);
            std::thread::spawn(move || p.take(&Key::File(7)))
        };
        std::thread::sleep(std::time::Duration::from_millis(20));
        p.finish(key, None);
        assert!(
            waiter.join().unwrap().is_none(),
            "a failed prefetch is asked again"
        );
    }
}

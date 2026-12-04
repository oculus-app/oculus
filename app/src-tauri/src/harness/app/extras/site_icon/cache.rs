//! One bounded cache record per site, with shorter lifetimes for misses.

use std::fs::{self, File};
use std::io::Read;
use std::path::Path;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use super::{image::INLINE_URL_BYTES, Fetch, Get};

const DAY: u64 = 24 * 60 * 60;
const FOUND_LIFE: u64 = 30 * DAY;
const MISS_LIFE: u64 = 7 * DAY;
// Allow JSON escaping overhead for the longest inline URL.
const RECORD_BYTES: u64 = 6 * INLINE_URL_BYTES + 1024;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    fetched_at: u64,
    #[serde(deserialize_with = "Deserialize::deserialize")]
    icon: Option<String>,
}

fn read(path: &Path) -> Option<Entry> {
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(RECORD_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > RECORD_BYTES {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

/// Save an entry atomically. Serialize writes so concurrent commands use
/// the platform helper's sibling temporary file safely.
fn write(path: &Path, entry: &Entry) -> Result<(), String> {
    static WRITES: Mutex<()> = Mutex::new(());
    let body = serde_json::to_vec(entry).map_err(|err| err.to_string())?;
    let _guard = WRITES.lock().unwrap();
    keyd_core::platform::files::replace_file(path, |temporary| fs::write(temporary, body))
}

/// On a cache miss, fetch once for the site and keep either a hit or a reachable miss.
pub(super) fn lookup(
    path: &Path,
    site: &str,
    hosts: &[String],
    get: &impl Get,
    clock: &impl Fn() -> u64,
) -> Option<String> {
    let now = clock();
    if let Some(entry) = read(path) {
        let life = if entry.icon.is_some() {
            FOUND_LIFE
        } else {
            MISS_LIFE
        };
        if now
            .checked_sub(entry.fetched_at)
            .is_some_and(|age| age < life)
        {
            return entry.icon;
        }
    }

    let mut fetched = Fetch::default();
    let icon = fetched.icon(site, hosts, get);
    let entry = Entry {
        fetched_at: clock(),
        icon,
    };
    let cache_failed =
        (entry.icon.is_some() || fetched.site_answered) && write(path, &entry).is_err();
    let failure = match (fetched.request_failed, cache_failed) {
        (true, true) => "request and cache write failed",
        (true, false) => "request failed",
        (false, true) => "cache write failed",
        (false, false) => return entry.icon,
    };
    elog!("[oculus] site icon for {site}: {failure}");
    entry.icon
}

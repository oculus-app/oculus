//! Batched site icons for the remote server and plugin rows in Settings.

mod cache;
mod http;
mod image;
#[cfg(test)]
mod tests;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;

use tokio::sync::Semaphore;
use tokio::task::JoinSet;
use url::{Host, Url};

use self::http::{Get, Response};

const MAX_HOSTS: usize = 40;
const PAGE_BYTES: u64 = 1024 * 1024;
const ICON_BYTES: u64 = 128 * 1024;
static WORKERS: Semaphore = Semaphore::const_new(4);

/// A plain, multi-label DNS name eligible for a site icon lookup.
fn dns_name(host: &str) -> bool {
    host.len() <= 253
        && host.contains('.')
        && host.split('.').all(|label| {
            !label.is_empty()
                && label.len() <= 63
                && !label.starts_with('-')
                && !label.ends_with('-')
                && label
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'-')
        })
        && matches!(Host::parse(host), Ok(Host::Domain(_)))
        && host != "home.arpa"
        && ![".local", ".internal", ".localhost", ".lan", ".home.arpa"]
            .iter()
            .any(|suffix| host.ends_with(suffix))
}

/// Approximate the site's registrable domain from a validated host.
fn site_of(host: &str) -> String {
    let labels: Vec<_> = host.split('.').collect();
    let last = labels.len() - 1;
    let keep = if last >= 2
        && labels[last].len() == 2
        && labels[last].bytes().all(|c| c.is_ascii_alphabetic())
        && ["co", "com", "org", "net", "ac", "edu", "gov"].contains(&labels[last - 1])
    {
        3
    } else {
        2
    };
    labels[labels.len().saturating_sub(keep)..].join(".")
}

#[derive(Default)]
struct SiteHosts {
    keys: Vec<String>,
    hosts: Vec<String>,
}

type Icons = HashMap<String, Option<String>>;

/// Resolve each site once, preserving the exact input spellings in the answer.
async fn lookup(
    hosts: Vec<String>,
    data: PathBuf,
    get: impl Get + 'static,
    clock: impl Fn() -> u64 + Send + Sync + 'static,
) -> Icons {
    let mut answer = Icons::new();
    let mut accepted = HashSet::new();
    let mut sites = HashMap::<String, SiteHosts>::new();
    for key in hosts {
        if answer.insert(key.clone(), None).is_some() {
            continue;
        }
        let host = key.to_ascii_lowercase();
        if !dns_name(&host) || (accepted.len() == MAX_HOSTS && !accepted.contains(&host)) {
            continue;
        }
        let group = sites.entry(site_of(&host)).or_default();
        group.keys.push(key);
        if accepted.insert(host.clone()) {
            group.hosts.push(host);
        }
    }

    let get = Arc::new(get);
    let clock = Arc::new(clock);
    let mut jobs = JoinSet::new();
    for (site, group) in sites {
        let get = Arc::clone(&get);
        let clock = Arc::clone(&clock);
        let path = data.join("site-icons").join(format!("{site}.json"));
        jobs.spawn(async move {
            let logged_site = site.clone();
            let icon = crate::runtime::blocking::run({
                let permit = WORKERS
                    .acquire()
                    .await
                    .expect("site icon workers stay open");
                move || {
                    let _permit = permit;
                    Ok(cache::lookup(&path, &site, &group.hosts, &*get, &*clock))
                }
            })
            .await
            .unwrap_or_else(|_| {
                elog!("[oculus] site icon for {logged_site}: worker failed");
                None
            });
            (group.keys, icon)
        });
    }
    while let Some(job) = jobs.join_next().await {
        if let Ok((keys, icon)) = job {
            for key in keys {
                answer.insert(key, icon.clone());
            }
        }
    }
    answer
}

#[derive(Default)]
struct Fetch {
    site_answered: bool,
    request_failed: bool,
}

impl Fetch {
    /// Try the site's homepage and conventional icon, then each alias in input order.
    fn icon(&mut self, site: &str, hosts: &[String], get: &impl Get) -> Option<String> {
        self.at(site, true, get).or_else(|| {
            hosts
                .iter()
                .filter(|host| host.as_str() != site)
                .find_map(|host| self.at(host, false, get))
        })
    }

    fn at(&mut self, host: &str, site: bool, get: &impl Get) -> Option<String> {
        let home = Url::parse(&format!("https://{host}/")).ok()?;
        self.request(&home, PAGE_BYTES, site, get)
            .and_then(|page| image::choose(&page.url, &page.body))
            .and_then(|link| match link {
                image::Link::Inline(icon) => Some(icon),
                image::Link::Remote(url) => self.image(&url, false, get),
            })
            .or_else(|| self.image(&home.join("favicon.ico").ok()?, site, get))
    }

    fn image(&mut self, url: &Url, site: bool, get: &impl Get) -> Option<String> {
        let response = self.request(url, ICON_BYTES + 1, site, get)?;
        image::encode(&response.body)
    }

    /// Record whether a site answered separately from whether its body held anything usable.
    fn request(&mut self, url: &Url, limit: u64, site: bool, get: &impl Get) -> Option<Response> {
        match get(url, limit) {
            Ok(response) => {
                self.site_answered |= site;
                response
            }
            Err(()) => {
                self.request_failed = true;
                None
            }
        }
    }
}

/// Return an image data URL or null for each requested host, keyed as supplied.
#[tauri::command]
pub async fn harness_site_icons(
    hosts: Vec<String>,
) -> Result<HashMap<String, Option<String>>, String> {
    Ok(lookup(
        hosts,
        crate::library::paths::data_dir(),
        http::get,
        crate::runtime::clock::now_secs,
    )
    .await)
}

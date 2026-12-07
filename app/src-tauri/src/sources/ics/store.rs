//! Secret storage and fetching for calendar links: keyd (`calendar.link.<id>`)
//! first, with the keychain + `ureq` fallback only when keyd is absent,
//! mirroring `CloudKey` in `providers/credentials/`. "Absent" also means keyd
//! was restarting, so a link saved then sits in the keychain: the first fetch
//! that finds keyd without it moves it into keyd, and Remove clears both.

use std::path::Path;

use keyd_core::link::{fetch_url, normalize_url, LinkResponse};
use keyd_core::names;

use crate::providers::credentials::{Credentialed, KeydError, Secret};

/// Keychain service for calendar links while keyd is absent.
const KEYCHAIN_SERVICE: &str = "com.tchan.oculus.calendar";

fn secret_name(calendar_id: i64) -> Result<String, String> {
    let id =
        u64::try_from(calendar_id).map_err(|_| format!("invalid calendar id {calendar_id}"))?;
    Ok(names::calendar_link(id))
}

/// Validates and stores the address for `calendar_id` in keyd, falling back to
/// the keychain only when keyd is absent. Never logs or echoes the address.
pub fn store_url(data_dir: &Path, calendar_id: i64, raw_url: &str) -> Result<(), String> {
    let normalized = normalize_url(raw_url).map_err(|e| e.to_string())?;
    let name = secret_name(calendar_id)?;
    let broker = Credentialed::at(data_dir);
    let keychain = Secret::new(KEYCHAIN_SERVICE, &name);
    store_in(&broker, &name, &normalized, |v| keychain.write(v))
}

/// Removes the stored address for `calendar_id` from keyd and the keychain
/// (where a link added while keyd was absent may still be).
pub fn delete_url(data_dir: &Path, calendar_id: i64) -> Result<(), String> {
    let name = secret_name(calendar_id)?;
    let broker = Credentialed::at(data_dir);
    let keychain = Secret::new(KEYCHAIN_SERVICE, &name);
    delete_in(&broker, &name, || keychain.delete())
}

/// Fetches the raw `.ics` bytes for `calendar_id` through keyd's `fetch_link`,
/// falling back to the keychain + direct `ureq` fetch (same policy) only when
/// keyd is absent.
pub fn fetch_bytes(data_dir: &Path, calendar_id: i64) -> Result<Vec<u8>, String> {
    let name = secret_name(calendar_id)?;
    let broker = Credentialed::at(data_dir);
    let keychain = Secret::new(KEYCHAIN_SERVICE, &name);
    let resp = fetch_in(
        &broker,
        &name,
        Keychain {
            read: &|| keychain.fetch(),
            delete: &|| keychain.delete(),
        },
        |url, label| fetch_url(url, label).map_err(|e| e.to_string()),
    )?;
    check_http_status(resp)
}

/// Fetches `raw_url` directly once (before saving on Add or Change address)
/// under the exact same HTTPS-only policy. Never logs or echoes the URL.
pub fn probe_bytes(raw_url: &str) -> Result<Vec<u8>, String> {
    let resp = fetch_url(raw_url, "calendar link").map_err(|e| e.to_string())?;
    check_http_status(resp)
}

fn check_http_status(resp: LinkResponse) -> Result<Vec<u8>, String> {
    if (200..300).contains(&resp.status) {
        return Ok(resp.body);
    }
    Err(format!("the server answered HTTP {}", resp.status))
}

fn store_in(
    broker: &Credentialed,
    name: &str,
    value: &str,
    keychain: impl FnOnce(&str) -> Result<(), String>,
) -> Result<(), String> {
    match broker.store(name, value) {
        Err(KeydError::Absent) => keychain(value),
        other => other.map_err(|e| e.to_string()),
    }
}

fn delete_in(
    broker: &Credentialed,
    name: &str,
    keychain: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    match broker.delete(name) {
        Ok(_) | Err(KeydError::Absent) => keychain(),
        Err(e) => Err(e.to_string()),
    }
}

/// The link's keychain item, read and deleted.
struct Keychain<'a> {
    read: &'a dyn Fn() -> Result<Option<String>, String>,
    delete: &'a dyn Fn() -> Result<(), String>,
}

fn fetch_in(
    broker: &Credentialed,
    name: &str,
    keychain: Keychain,
    direct_fetch: impl FnOnce(&str, &str) -> Result<LinkResponse, String>,
) -> Result<LinkResponse, String> {
    let stored =
        || -> Result<Option<String>, String> { Ok((keychain.read)()?.filter(|v| !v.is_empty())) };
    match broker.fetch_link(name) {
        Ok(resp) => Ok(resp),
        Err(KeydError::Absent) => {
            let url = stored()?.ok_or_else(|| format!("no address is stored for {name}"))?;
            direct_fetch(&url, name)
        }
        Err(missing @ KeydError::Missing(_)) => {
            let Some(url) = stored()? else {
                return Err(missing.to_string());
            };
            broker.store(name, &url).map_err(|e| e.to_string())?;
            if let Err(e) = (keychain.delete)() {
                elog!("[oculus] calendar link {name} moved to keyd; its keychain copy stays: {e}");
            }
            broker.fetch_link(name).map_err(|e| e.to_string())
        }
        Err(other) => Err(other.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{FakeKeyd, Scratch};
    use serde_json::json;

    #[test]
    fn with_keyd_installed_the_keychain_is_only_cleared_on_remove() {
        let dir = Scratch::new("ics-link-keyd");
        let keyd = FakeKeyd::start(&dir, |req, _| match req["op"].as_str().unwrap() {
            "store" => (json!({"stored": true}), vec![]),
            "fetch_link" => (
                json!({"status": 200}),
                b"BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n".to_vec(),
            ),
            _ => (json!({"existed": true}), vec![]),
        });
        let broker = Credentialed::at(&dir);
        store_in(
            &broker,
            "calendar.link.7",
            "https://cal.example/secret.ics",
            |_| panic!("must not write keychain"),
        )
        .unwrap();
        let resp = fetch_in(
            &broker,
            "calendar.link.7",
            Keychain {
                read: &|| panic!("must not read keychain"),
                delete: &|| panic!("must not delete keychain"),
            },
            |_, _| panic!("must not direct fetch"),
        )
        .unwrap();
        assert_eq!(resp.status, 200);
        assert!(resp.body.starts_with(b"BEGIN:VCALENDAR"));
        let cleared = std::cell::Cell::new(false);
        delete_in(&broker, "calendar.link.7", || {
            cleared.set(true);
            Ok(())
        })
        .unwrap();
        assert!(cleared.get(), "Remove clears a keychain copy too");
        assert_eq!(keyd.ops(), ["store", "fetch_link", "delete"]);
        assert_eq!(keyd.requests()[1].0["name"], "calendar.link.7");
    }

    #[test]
    fn without_keyd_the_keychain_fallback_stores_fetches_and_deletes() {
        let dir = Scratch::new("ics-link-absent");
        let broker = Credentialed::at(&dir);
        let stored = std::cell::RefCell::new(None::<String>);
        store_in(
            &broker,
            "calendar.link.3",
            "https://cal.example/a.ics",
            |v| {
                *stored.borrow_mut() = Some(v.to_string());
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(
            stored.borrow().as_deref(),
            Some("https://cal.example/a.ics")
        );

        let resp = fetch_in(
            &broker,
            "calendar.link.3",
            Keychain {
                read: &|| Ok(stored.borrow().clone()),
                delete: &|| panic!("must not delete while keyd is absent"),
            },
            |url, label| {
                assert_eq!(url, "https://cal.example/a.ics");
                assert_eq!(label, "calendar.link.3");
                Ok(LinkResponse {
                    status: 200,
                    body: b"BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n".to_vec(),
                })
            },
        )
        .unwrap();
        assert_eq!(resp.status, 200);

        delete_in(&broker, "calendar.link.3", || {
            *stored.borrow_mut() = None;
            Ok(())
        })
        .unwrap();
        assert!(stored.borrow().is_none());
    }

    #[test]
    fn keyd_errors_surface_and_never_fall_back_to_keychain() {
        let dir = Scratch::new("ics-link-refused");
        let _keyd = FakeKeyd::start(&dir, |_, _| {
            (
                json!({"error": "upstream", "detail": "calendar.link.4: timed out"}),
                vec![],
            )
        });
        let broker = Credentialed::at(&dir);
        let err = fetch_in(
            &broker,
            "calendar.link.4",
            Keychain {
                read: &|| panic!("must not fall back"),
                delete: &|| panic!("must not fall back"),
            },
            |_, _| panic!("must not direct fetch"),
        )
        .unwrap_err();
        assert!(err.contains("timed out"), "{err}");
    }

    #[test]
    fn a_link_saved_while_keyd_was_down_moves_into_keyd_on_the_next_fetch() {
        let dir = Scratch::new("ics-link-strand");
        let vault = std::sync::Mutex::new(None::<String>);
        let keyd = FakeKeyd::start(&dir, move |req, _| match req["op"].as_str().unwrap() {
            "store" => {
                *vault.lock().unwrap() = req["value"].as_str().map(str::to_string);
                (json!({"stored": true}), vec![])
            }
            "fetch_link" if vault.lock().unwrap().is_some() => (
                json!({"status": 200}),
                b"BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n".to_vec(),
            ),
            _ => (
                json!({"error": "missing", "detail": "no address is stored for calendar.link.5"}),
                vec![],
            ),
        });
        let broker = Credentialed::at(&dir);
        let item = std::cell::RefCell::new(Some("https://cal.example/a.ics".to_string()));
        let resp = fetch_in(
            &broker,
            "calendar.link.5",
            Keychain {
                read: &|| Ok(item.borrow().clone()),
                delete: &|| {
                    *item.borrow_mut() = None;
                    Ok(())
                },
            },
            |_, _| panic!("keyd is up: no direct fetch"),
        )
        .unwrap();
        assert_eq!(resp.status, 200);
        assert!(item.borrow().is_none(), "the keychain copy is gone");
        assert_eq!(keyd.ops(), ["fetch_link", "store", "fetch_link"]);
        assert_eq!(keyd.requests()[1].0["value"], "https://cal.example/a.ics");
    }

    #[test]
    fn keyd_missing_with_no_keychain_copy_says_so() {
        let dir = Scratch::new("ics-link-none");
        let _keyd = FakeKeyd::start(&dir, |_, _| {
            (
                json!({"error": "missing", "detail": "no address is stored for calendar.link.6"}),
                vec![],
            )
        });
        let err = fetch_in(
            &Credentialed::at(&dir),
            "calendar.link.6",
            Keychain {
                read: &|| Ok(None),
                delete: &|| panic!("nothing to delete"),
            },
            |_, _| panic!("must not direct fetch"),
        )
        .unwrap_err();
        assert!(err.contains("no address is stored"), "{err}");
    }
}

//! Secret storage and fetching for calendar links: keyd (`calendar.link.<id>`)
//! first, with the keychain + `ureq` fallback only when keyd is absent,
//! mirroring `CloudKey` in `providers/credentials/`.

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

/// Removes the stored address for `calendar_id` from keyd, falling back to the
/// keychain only when keyd is absent.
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
        || keychain.fetch(),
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
        Err(KeydError::Absent) => keychain(),
        other => other.map(|_| ()).map_err(|e| e.to_string()),
    }
}

fn fetch_in(
    broker: &Credentialed,
    name: &str,
    keychain_read: impl FnOnce() -> Result<Option<String>, String>,
    direct_fetch: impl FnOnce(&str, &str) -> Result<LinkResponse, String>,
) -> Result<LinkResponse, String> {
    match broker.fetch_link(name) {
        Ok(resp) => Ok(resp),
        Err(KeydError::Absent) => {
            let url = keychain_read()?
                .filter(|v| !v.is_empty())
                .ok_or_else(|| format!("no address is stored for {name}"))?;
            direct_fetch(&url, name)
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
    fn with_keyd_installed_the_keychain_is_never_touched() {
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
            || panic!("must not read keychain"),
            |_, _| panic!("must not direct fetch"),
        )
        .unwrap();
        assert_eq!(resp.status, 200);
        assert!(resp.body.starts_with(b"BEGIN:VCALENDAR"));
        delete_in(&broker, "calendar.link.7", || {
            panic!("must not delete keychain")
        })
        .unwrap();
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
            || Ok(stored.borrow().clone()),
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
            || panic!("must not fall back"),
            |_, _| panic!("must not direct fetch"),
        )
        .unwrap_err();
        assert!(err.contains("timed out"), "{err}");
    }
}

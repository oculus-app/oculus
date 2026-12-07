use std::sync::Arc;
use std::time::Duration;

use super::{Client, KeydError};
use crate::ops::State;
use crate::platform::memory;
use crate::server::Server;
use crate::test_support::{Answer, FakeOrigin, Peers, Scratch, BUILD};
use crate::vault::{MasterKey, NoLegacy, StaticKey};

fn start_server(
    dir: &Scratch,
    peers: Peers,
    loopback: bool,
) -> (Client, std::thread::JoinHandle<()>) {
    let (listener, connector) = memory::listener();
    let mut state = State::new(
        BUILD,
        dir.0.clone(),
        Box::new(StaticKey(MasterKey::from_bytes([11; 32]))),
        Box::new(NoLegacy),
    );
    if loopback {
        state = state.with_loopback_links(Some(Duration::from_secs(5)));
    }
    let server = Arc::new(Server::new(state, Box::new(peers), Duration::from_secs(60)));
    let handle = std::thread::spawn(move || server.run(&[listener]));
    let client = Client {
        endpoint: dir.0.join("memory"),
        connect: Arc::new(move || Ok(connector.connect())),
    };
    (client, handle)
}

#[test]
fn client_stores_fetches_and_deletes_a_calendar_link() {
    let origin = FakeOrigin::start(|_| Answer {
        status: 200,
        headers: vec![("Content-Type", "text/calendar".into())],
        body: b"BEGIN:VCALENDAR\r\nPRODID:-//Test//EN\r\nEND:VCALENDAR\r\n".to_vec(),
    });
    let dir = Scratch::new("client-link");
    let (client, _h) = start_server(&dir, Peers::admit(), true);

    let secret = crate::names::calendar_link(12);
    assert!(!client.has(&secret).unwrap());
    client
        .store(&secret, &format!("{}/private-token/cal.ics", origin.origin))
        .unwrap();
    assert!(client.has(&secret).unwrap());

    let resp = client.fetch_link(&secret).unwrap();
    assert_eq!(resp.status, 200);
    assert!(resp.body.starts_with(b"BEGIN:VCALENDAR"));

    assert!(client.delete(&secret).unwrap());
    assert!(!client.has(&secret).unwrap());
    assert!(matches!(
        client.fetch_link(&secret),
        Err(KeydError::Missing(_))
    ));
}

#[test]
fn client_fetch_link_is_refused_for_unknown_caller_role() {
    let dir = Scratch::new("client-link-role");
    let (client, _h) = start_server(&dir, Peers::admit_as(crate::platform::Role::Unknown), true);
    assert!(matches!(
        client.fetch_link("calendar.link.1"),
        Err(KeydError::Caller(_))
    ));
}

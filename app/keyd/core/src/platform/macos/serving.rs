//! Whether the process serving a client's connection is keyd, checked in
//! `connect` before a byte is sent, so no credential or session reaches
//! another listener on keyd's socket path.
//!
//! The rule follows the client's own signature: a client signed with a Team
//! ID requires keyd's helper (`com.tchan.oculus.keyd`) signed by that team;
//! an ad-hoc client (dev builds, `cargo test`) requires a same-user process
//! with a valid signature. Both require keyd's user, read from the audit
//! token, since `getpeereid` on a client names whoever called `listen`.
//!
//! The peer's token names the last process to use the server's end. Until
//! keyd accepts, that is whoever listens: launchd, pid 1, while it starts
//! keyd on demand (about a second and a half cold), or the previous keyd if
//! it exited idle with the connection queued. So the check waits for the
//! peer to be neither before it judges it, unless the other end has hung up.

use std::os::fd::AsRawFd;
use std::os::unix::net::UnixStream;
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use super::code::{self, AuditToken, Guest, Requirement};

/// launchd's pid: the listener's owner before keyd has accepted.
const LAUNCHD: u32 = 1;

/// How long keyd may take to accept. launchd's cold start is about a second
/// and a half; this matches the client's `ping` timeout.
const ACCEPT_WAIT: Duration = Duration::from_secs(10);
const POLL: Duration = Duration::from_millis(5);

/// The client's own Team ID, read once per process.
fn own_team() -> &'static Result<Option<String>, String> {
    static TEAM: OnceLock<Result<Option<String>, String>> = OnceLock::new();
    TEAM.get_or_init(code::own_team)
}

pub(super) fn check(stream: &UnixStream) -> Result<(), String> {
    let team = own_team()
        .as_ref()
        .map_err(|e| format!("this program's Team ID is unknown: {e}"))?;
    let fd = stream.as_raw_fd();
    let token = accepted(|| code::peer_token(fd), || hung_up(fd), ACCEPT_WAIT)?;
    judge(&token, team.as_deref())
}

/// The other end of `fd` is closed: nothing will ever accept it.
fn hung_up(fd: std::os::fd::RawFd) -> bool {
    let mut p = libc::pollfd {
        fd,
        events: libc::POLLIN,
        revents: 0,
    };
    let ready = unsafe { libc::poll(&mut p, 1, 0) };
    ready > 0 && p.revents & libc::POLLHUP != 0
}

/// The peer's token once a process other than launchd holds the server's
/// end. A token that cannot be read (the previous keyd gone) is waited out
/// too, unless the connection has hung up; past `within`, the last reason
/// is the error.
fn accepted(
    mut peer: impl FnMut() -> Result<AuditToken, String>,
    mut hung_up: impl FnMut() -> bool,
    within: Duration,
) -> Result<AuditToken, String> {
    let start = Instant::now();
    loop {
        let why = match peer() {
            Ok(token) if code::token_pid(&token) != LAUNCHD => return Ok(token),
            Ok(_) => "launchd still holds keyd's socket".to_string(),
            Err(e) if hung_up() => return Err(format!("the listener hung up: {e}")),
            Err(e) => e,
        };
        if start.elapsed() >= within {
            return Err(format!("keyd did not accept within {within:?}: {why}"));
        }
        std::thread::sleep(POLL);
    }
}

/// `Ok` when the process `token` names is keyd for a client signed by
/// `team` (`None`: ad-hoc).
fn judge(token: &AuditToken, team: Option<&str>) -> Result<(), String> {
    let me = unsafe { libc::geteuid() };
    let uid = code::token_uid(token);
    let pid = code::token_pid(token);
    if uid != me {
        return Err(format!(
            "the listener (pid {pid}) runs as uid {uid}, not {me}"
        ));
    }
    let requirement = Requirement::new(&code::keyd_requirement(team)?)?;
    Guest::of(token)?
        .check(&requirement)
        .map_err(|e| format!("the listener (pid {pid}) is not keyd: {e}"))
}

/// For tests: the check with the client's team given rather than read.
#[cfg(test)]
fn check_as(fd: std::os::fd::RawFd, team: Option<&str>) -> Result<(), String> {
    judge(
        &accepted(|| code::peer_token(fd), || hung_up(fd), ACCEPT_WAIT)?,
        team,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    const TEAM: &str = "ABCDE12345";

    fn token(pid: u32) -> AuditToken {
        let mut t = [0; 8];
        t[1] = unsafe { libc::geteuid() };
        t[5] = pid;
        t
    }

    #[test]
    fn the_check_waits_out_launchd_and_a_gone_keyd() {
        let mut seen = vec![
            Ok(token(LAUNCHD)),
            Err("LOCAL_PEERTOKEN: no such process".to_string()),
            Ok(token(LAUNCHD)),
            Ok(token(4242)),
        ]
        .into_iter();
        let got = accepted(|| seen.next().unwrap(), || false, Duration::from_secs(5)).unwrap();
        assert_eq!(code::token_pid(&got), 4242);

        // launchd holding the socket is never a hang-up, however it looks.
        let err = accepted(|| Ok(token(LAUNCHD)), || true, Duration::from_millis(30)).unwrap_err();
        assert!(err.contains("launchd still holds"), "{err}");
    }

    #[test]
    fn a_listener_that_closed_the_connection_fails_at_once() {
        let dir = scratch("closed");
        let sock = dir.join("k.sock");
        let listener = std::os::unix::net::UnixListener::bind(&sock).unwrap();
        let stream = UnixStream::connect(&sock).unwrap();
        drop(listener.accept().unwrap());
        drop(listener);

        let start = Instant::now();
        let err = check_as(stream.as_raw_fd(), None).unwrap_err();
        assert!(err.contains("hung up"), "{err}");
        assert!(
            start.elapsed() < Duration::from_secs(1),
            "{:?}",
            start.elapsed()
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn another_users_listener_is_refused_before_its_code_is_read() {
        let mut other = token(std::process::id());
        other[1] = unsafe { libc::geteuid() } + 1;
        let err = judge(&other, None).unwrap_err();
        assert!(err.contains("runs as uid"), "{err}");
    }

    fn scratch(name: &str) -> std::path::PathBuf {
        // Short: a socket path is limited to 104 bytes.
        let dir = std::path::PathBuf::from(format!("/tmp/keyd-srv-{name}-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// This test process listens, as a dev keyd or the app's fake keyd does:
    /// an ad-hoc client accepts it, and a client with a Team ID does not.
    #[test]
    fn a_same_user_listener_passes_an_ad_hoc_client_and_fails_a_team_one() {
        let dir = scratch("self");
        let sock = dir.join("k.sock");
        let _listener = std::os::unix::net::UnixListener::bind(&sock).unwrap();
        let stream = UnixStream::connect(&sock).unwrap();
        let fd = stream.as_raw_fd();

        assert_eq!(check_as(fd, None), Ok(()));
        assert_eq!(check(&stream), Ok(()), "a test binary has no team");
        let err = check_as(fd, Some(TEAM)).unwrap_err();
        assert!(err.contains("is not keyd"), "{err}");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// Another program squatting on the socket path: a client with a Team ID
    /// refuses it, and `connect` as a whole sends it nothing.
    #[test]
    fn an_untrusted_listener_is_refused_by_a_team_client() {
        let dir = scratch("nc");
        let sock = dir.join("k.sock");
        let mut squatter = Command::new("/usr/bin/nc")
            .arg("-lU")
            .arg(&sock)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let deadline = Instant::now() + Duration::from_secs(10);
        let stream = loop {
            match UnixStream::connect(&sock) {
                Ok(s) => break s,
                Err(_) if Instant::now() < deadline => std::thread::sleep(POLL),
                Err(e) => panic!("nc never listened: {e}"),
            }
        };
        let err = check_as(stream.as_raw_fd(), Some(TEAM)).unwrap_err();
        assert!(err.contains("is not keyd"), "{err}");
        assert!(err.contains(&format!("pid {}", squatter.id())), "{err}");
        squatter.kill().ok();
        squatter.wait().ok();
        std::fs::remove_dir_all(&dir).ok();
    }
}

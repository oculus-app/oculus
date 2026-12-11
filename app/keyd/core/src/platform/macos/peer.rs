//! Who is on the other end of the socket, and whether keyd serves them.
//!
//! The uid comes from `getpeereid`, the code from the audit token
//! (`code.rs`). Under `Policy::Install` keyd admits only executables inside
//! the app its helper app is nested in (Oculus.app), only while that app's
//! seal, nested code included, verifies strictly, and only when the caller
//! and the app satisfy the requirements keyd's own Team ID sets: signed by
//! that team as the app or the CLI, or anything when keyd is ad-hoc. Under
//! `SameUser` (dev builds, which have no bundle) any same-user caller
//! (docs/architecture.md).

use std::os::fd::{AsRawFd, RawFd};
use std::path::{Path, PathBuf};
use std::ptr;

use core_foundation::base::TCFType;
use core_foundation::bundle::CFBundle;
use core_foundation::string::CFString;
use core_foundation::url::CFURL;
use core_foundation_sys::base::{CFRelease, CFTypeRef, OSStatus};
use core_foundation_sys::url::CFURLRef;

use super::code::{self, Guest, Requirement, K_SEC_CS_DEFAULT_FLAGS};
use crate::platform::{Caller, Conn, PeerCheck, Policy, Role, Stream};

type SecStaticCodeRef = *const std::ffi::c_void;

// SecStaticCode.h
const K_SEC_CS_CHECK_ALL_ARCHITECTURES: u32 = 1 << 0;
const K_SEC_CS_CHECK_NESTED_CODE: u32 = 1 << 3;
const K_SEC_CS_STRICT_VALIDATE: u32 = 1 << 4;

#[link(name = "Security", kind = "framework")]
extern "C" {
    fn SecStaticCodeCreateWithPath(
        path: CFURLRef,
        flags: u32,
        static_code: *mut SecStaticCodeRef,
    ) -> OSStatus;
    fn SecStaticCodeCheckValidity(
        static_code: SecStaticCodeRef,
        flags: u32,
        requirement: *const std::ffi::c_void,
    ) -> OSStatus;
}

pub(crate) struct Check {
    policy: Policy,
    /// keyd's own Team ID, read once; an error refuses every caller under
    /// `Install` rather than falling back to the ad-hoc rules.
    team: Result<Option<String>, String>,
}

impl Check {
    pub(crate) fn new(policy: Policy) -> Check {
        Check {
            policy,
            team: code::own_team(),
        }
    }
}

impl PeerCheck for Check {
    fn inspect(&self, conn: &Conn) -> Caller {
        let fd = match &conn.0 {
            Stream::Os(stream) => stream.as_raw_fd(),
            #[cfg(test)]
            Stream::Memory(_) => {
                return Caller {
                    problems: vec!["not a socket".into()],
                    ..Caller::default()
                }
            }
        };
        // Dev builds check the signature alone; a bundled keyd checks it
        // against the requirement its own team sets.
        let requirement = match self.policy {
            Policy::SameUser => Requirement::new("always"),
            Policy::Install => self
                .team
                .clone()
                .and_then(|team| code::caller_requirement(team.as_deref()))
                .and_then(|text| Requirement::new(&text)),
        };
        let mut caller = inspect(fd, requirement);
        caller.role = role(self.policy, caller.path.as_deref());
        if caller.role == Role::App {
            caller.application = caller.path.as_deref().and_then(application);
        }
        caller
    }

    fn admit(&self, caller: &Caller) -> Result<(), String> {
        admit(self.policy, &self.team, caller)
    }
}

/// Under `Install`, the app is the bundle itself (as `SecCodeCopyPath`
/// reports a main executable) and the CLI is `Contents/MacOS/oculus`. A dev
/// build has no bundle, so its binaries are told apart by file name.
fn role(policy: Policy, path: Option<&Path>) -> Role {
    let Some(path) = path else {
        return Role::Unknown;
    };
    match policy {
        Policy::Install => match trust_root() {
            Ok(bundle) => role_in_bundle(
                &bundle,
                &path.canonicalize().unwrap_or_else(|_| path.to_path_buf()),
            ),
            Err(_) => Role::Unknown,
        },
        Policy::SameUser => match path.file_name().and_then(|n| n.to_str()) {
            Some("oculus") => Role::Cli,
            Some("app") => Role::App,
            _ => Role::Unknown,
        },
    }
}

/// What WebKit calls the app: the bundle's `CFBundleIdentifier` when the
/// path is a bundle (as `SecCodeCopyPath` reports a main executable), else
/// the executable's file name.
fn application(path: &Path) -> Option<String> {
    if path.extension().and_then(|e| e.to_str()) != Some("app") {
        return path.file_name()?.to_str().map(str::to_string);
    }
    let bundle = CFBundle::new(CFURL::from_path(path, true)?)?;
    let id = bundle
        .info_dictionary()
        .find(CFString::from_static_string("CFBundleIdentifier"))?
        .downcast::<CFString>()?;
    Some(id.to_string())
}

fn role_in_bundle(bundle: &Path, path: &Path) -> Role {
    if path == bundle {
        Role::App
    } else if path == bundle.join("Contents/MacOS/oculus") {
        Role::Cli
    } else {
        Role::Unknown
    }
}

/// Who is on the other end of `fd`; `valid` only when its running code is
/// intact and satisfies `requirement`.
fn inspect(fd: RawFd, requirement: Result<Requirement, String>) -> Caller {
    let mut c = Caller::default();

    let (mut uid, mut gid) = (0 as libc::uid_t, 0 as libc::gid_t);
    if unsafe { libc::getpeereid(fd, &mut uid, &mut gid) } == 0 {
        c.uid = Some(uid);
    } else {
        c.problems
            .push(format!("getpeereid: {}", std::io::Error::last_os_error()));
    }

    let token = match code::peer_token(fd) {
        Ok(token) => token,
        Err(e) => {
            c.problems.push(e);
            return c;
        }
    };
    c.pid = Some(code::token_pid(&token));
    let guest = match Guest::of(&token) {
        Ok(guest) => guest,
        Err(e) => {
            c.problems.push(e);
            return c;
        }
    };
    let (path, identifier) = guest.path_and_identifier();
    match path {
        Ok(path) => c.path = Some(path),
        Err(e) => c.problems.push(e),
    }
    match identifier {
        Ok(identifier) => c.identifier = identifier,
        Err(e) => c.problems.push(e),
    }
    match requirement.and_then(|req| guest.check(&req)) {
        Ok(()) => c.valid = true,
        Err(e) => c.problems.push(e),
    }
    c
}

/// `Ok` to serve the caller, or why not. Runs before any request is read.
/// `team` is keyd's own Team ID.
fn admit(
    policy: Policy,
    team: &Result<Option<String>, String>,
    caller: &Caller,
) -> Result<(), String> {
    let me = unsafe { libc::geteuid() };
    match caller.uid {
        Some(uid) if uid == me => {}
        Some(uid) => return Err(format!("uid {uid} is not keyd's uid {me}")),
        None => return Err("the caller's uid is unknown".to_string()),
    }
    if policy == Policy::SameUser {
        return Ok(());
    }

    let team = team
        .as_ref()
        .map_err(|e| format!("keyd's own Team ID is unknown: {e}"))?;
    let bundle = trust_root()?;
    let path = caller.path.as_ref().ok_or("the caller's path is unknown")?;
    let path = path
        .canonicalize()
        .map_err(|e| format!("canonicalizing {}: {e}", path.display()))?;
    if !in_bundle(&bundle, &path) {
        return Err(format!(
            "{} is outside {}",
            path.display(),
            bundle.display()
        ));
    }
    if !caller.valid {
        return Err(format!(
            "the caller's running code is not valid ({})",
            caller.problems.join("; ")
        ));
    }
    let requirement = Requirement::new(&code::bundle_requirement(team.as_deref())?)?;
    seal_check(&bundle, &requirement)
}

/// The app whose executables keyd serves: the outermost `*.app` above keyd's
/// own executable, which for the shipped helper is Oculus.app.
fn trust_root() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("current_exe: {e}"))?;
    let exe = exe
        .canonicalize()
        .map_err(|e| format!("canonicalizing {}: {e}", exe.display()))?;
    super::outermost_app(&exe)
        .ok_or_else(|| format!("keyd is not inside an app bundle ({})", exe.display()))
}

/// SecCodeCopyPath reports a main executable as the bundle itself, and any
/// other executable or nested helper app by its own path under `Contents/`.
fn in_bundle(bundle: &Path, caller: &Path) -> bool {
    caller == bundle || caller.starts_with(bundle.join("Contents"))
}

/// Strict validation of the whole bundle on disk, nested code included,
/// against `requirement`: with a Team ID, an ad-hoc app that a copy of the
/// helper was put into fails here however intact its seal.
fn seal_check(bundle: &Path, requirement: &Requirement) -> Result<(), String> {
    let url =
        CFURL::from_path(bundle, true).ok_or_else(|| format!("no URL for {}", bundle.display()))?;
    let mut sc: SecStaticCodeRef = ptr::null();
    let st = unsafe {
        SecStaticCodeCreateWithPath(url.as_concrete_TypeRef(), K_SEC_CS_DEFAULT_FLAGS, &mut sc)
    };
    if st != 0 || sc.is_null() {
        return Err(format!("SecStaticCodeCreateWithPath: OSStatus {st}"));
    }
    let flags =
        K_SEC_CS_STRICT_VALIDATE | K_SEC_CS_CHECK_ALL_ARCHITECTURES | K_SEC_CS_CHECK_NESTED_CODE;
    let st = unsafe { SecStaticCodeCheckValidity(sc, flags, requirement.as_ptr()) };
    unsafe { CFRelease(sc as CFTypeRef) };
    if st != 0 {
        return Err(format!(
            "the bundle's seal does not verify against `{}`: OSStatus {st}",
            requirement.text()
        ));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The requirement an ad-hoc keyd sets.
    fn ad_hoc() -> Requirement {
        Requirement::new(&code::bundle_requirement(None).unwrap()).unwrap()
    }

    /// The requirements a keyd signed by a made-up team sets.
    const TEAM: &str = "ABCDE12345";
    fn of_team(text: fn(Option<&str>) -> Result<String, String>) -> Requirement {
        Requirement::new(&text(Some(TEAM)).unwrap()).unwrap()
    }

    #[test]
    fn bundle_membership_is_component_wise() {
        let b = Path::new("/Applications/Oculus.app");
        assert!(in_bundle(b, b));
        assert!(in_bundle(
            b,
            Path::new("/Applications/Oculus.app/Contents/MacOS/oculus")
        ));
        assert!(!in_bundle(
            b,
            Path::new("/Applications/Oculus.app.evil/Contents/MacOS/x")
        ));
        assert!(!in_bundle(b, Path::new("/Applications/Oculus.appx")));
        assert!(!in_bundle(
            b,
            Path::new("/Applications/Oculus.app/Resources/x")
        ));
    }

    #[test]
    fn another_uid_is_refused_under_either_policy() {
        let me = unsafe { libc::geteuid() };
        let other = Caller {
            uid: Some(me + 1),
            valid: true,
            ..Caller::default()
        };
        let unknown = Caller {
            uid: None,
            valid: true,
            ..Caller::default()
        };
        for policy in [Policy::SameUser, Policy::Install] {
            assert!(admit(policy, &Ok(None), &other).is_err());
            assert!(admit(policy, &Ok(None), &unknown).is_err());
        }
        assert!(admit(
            Policy::SameUser,
            &Ok(None),
            &Caller {
                uid: Some(me),
                ..Caller::default()
            }
        )
        .is_ok());
    }

    #[test]
    fn outside_a_bundle_the_bundle_policy_admits_no_one() {
        let me = unsafe { libc::geteuid() };
        let exe = std::env::current_exe().unwrap();
        let caller = Caller {
            uid: Some(me),
            path: Some(exe),
            valid: true,
            ..Caller::default()
        };
        let err = admit(Policy::Install, &Ok(None), &caller).unwrap_err();
        assert!(err.contains("not inside an app bundle"), "{err}");
    }

    #[test]
    fn roles_come_from_the_bundle_or_in_dev_from_the_file_name() {
        let b = Path::new("/Applications/Oculus.app");
        assert_eq!(role_in_bundle(b, b), Role::App);
        assert_eq!(
            role_in_bundle(
                b,
                Path::new("/Applications/Oculus.app/Contents/MacOS/oculus")
            ),
            Role::Cli
        );
        assert_eq!(
            role_in_bundle(
                b,
                Path::new("/Applications/Oculus.app/Contents/Helpers/Oculus Helper.app")
            ),
            Role::Unknown,
            "keyd's own helper app is in the bundle but neither the app nor the CLI"
        );
        assert_eq!(
            role_in_bundle(b, Path::new("/elsewhere/oculus")),
            Role::Unknown
        );

        let dev = |p: &str| role(Policy::SameUser, Some(Path::new(p)));
        assert_eq!(dev("/x/target/debug/oculus"), Role::Cli);
        assert_eq!(dev("/x/target/debug/app"), Role::App);
        assert_eq!(dev("/usr/bin/python3"), Role::Unknown);
        assert_eq!(role(Policy::SameUser, None), Role::Unknown);
        // The test binary is in no bundle, so the install policy knows no one.
        assert_eq!(
            role(Policy::Install, Some(Path::new("/Applications/Oculus.app"))),
            Role::Unknown
        );
    }

    #[test]
    fn the_application_is_the_bundle_identifier_or_the_executable_name() {
        assert_eq!(
            application(Path::new("/x/target/debug/app")).as_deref(),
            Some("app")
        );
        let root = std::env::temp_dir().join(format!("keyd-application-{}", std::process::id()));
        let bundle = root.join("Oculus.app");
        std::fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
        assert_eq!(application(&bundle), None, "no Info.plist, no identifier");
        let other = root.join("Bare.app");
        std::fs::create_dir_all(other.join("Contents")).unwrap();
        std::fs::write(
            other.join("Contents/Info.plist"),
            r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>com.tchan.oculus</string>
<key>CFBundleExecutable</key><string>app</string>
</dict></plist>"#,
        )
        .unwrap();
        assert_eq!(application(&other).as_deref(), Some("com.tchan.oculus"));
        std::fs::remove_dir_all(&root).ok();
    }

    /// The whole check over a real socket: this test process is the caller.
    #[test]
    fn a_connection_from_this_process_is_inspected_and_judged_by_policy() {
        let dir = std::env::temp_dir().join(format!("keyd-peer-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let sock = dir.join("k.sock");
        let listener = crate::platform::Listener::bind(&sock).unwrap();
        let _client = crate::platform::connect(&sock).unwrap();
        let conn = listener.accept().unwrap();

        let me = unsafe { libc::geteuid() };
        let dev = Check::new(Policy::SameUser);
        let caller = dev.inspect(&conn);
        assert_eq!(caller.uid, Some(me), "{:?}", caller.problems);
        assert_eq!(
            caller.role,
            Role::Unknown,
            "a test binary is neither the app nor the CLI"
        );
        assert!(dev.admit(&caller).is_ok());
        let err = Check::new(Policy::Install).admit(&caller).unwrap_err();
        assert!(err.contains("not inside an app bundle"), "{err}");
        std::fs::remove_dir_all(&dir).ok();
    }

    use std::process::{Command, Stdio};
    use std::time::{Duration, Instant};

    /// `<name>.app` in `dir`: a Mach-O copied from `executable`, a sealed
    /// resource and an Info.plist, unsigned.
    fn unsigned_bundle(dir: &Path, name: &str, executable: &str) -> PathBuf {
        let bundle = dir.join(format!("{name}.app"));
        std::fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
        std::fs::create_dir_all(bundle.join("Contents/Resources")).unwrap();
        std::fs::copy(executable, bundle.join("Contents/MacOS").join(name)).unwrap();
        std::fs::write(bundle.join("Contents/Resources/data.txt"), "sealed").unwrap();
        std::fs::write(
            bundle.join("Contents/Info.plist"),
            format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleExecutable</key><string>{name}</string>
<key>CFBundleIdentifier</key><string>test.keyd.{name}</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>"#
            ),
        )
        .unwrap();
        bundle
    }

    /// Ad-hoc signs `bundle`, which seals any helper already signed inside it.
    /// Panics if `codesign` fails.
    fn sign(bundle: &Path) {
        let out = Command::new("codesign")
            .args(["-s", "-", "-f", "--timestamp=none"])
            .arg(bundle)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "codesign: {}",
            String::from_utf8_lossy(&out.stderr)
        );
    }

    fn signed_bundle(dir: &Path, name: &str, executable: &str) -> PathBuf {
        let bundle = unsigned_bundle(dir, name, executable);
        sign(&bundle);
        bundle
    }

    #[test]
    fn the_seal_check_accepts_a_signed_bundle_and_refuses_one_changed_after_signing() {
        let dir = std::env::temp_dir().join(format!("keyd-seal-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bundle = signed_bundle(&dir, "Sealed", "/usr/bin/true");

        assert_eq!(seal_check(&bundle, &ad_hoc()), Ok(()));

        let resource = bundle.join("Contents/Resources/data.txt");
        std::fs::write(&resource, "edited").unwrap();
        let err = seal_check(&bundle, &ad_hoc()).unwrap_err();
        assert!(err.contains("seal does not verify"), "{err}");

        std::fs::write(&resource, "sealed").unwrap();
        assert_eq!(seal_check(&bundle, &ad_hoc()), Ok(()));
        std::fs::write(bundle.join("Contents/Resources/added.txt"), "new").unwrap();
        let err = seal_check(&bundle, &ad_hoc()).unwrap_err();
        assert!(err.contains("seal does not verify"), "{err}");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// keyd's helper is nested code of the app: the app's seal covers it, so
    /// a helper edited after signing fails the check keyd makes on the app.
    #[test]
    fn the_seal_check_covers_a_nested_helper() {
        let dir = std::env::temp_dir().join(format!("keyd-seal-nested-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        std::fs::create_dir_all(&dir).unwrap();
        let outer = unsigned_bundle(&dir, "Outer", "/usr/bin/true");
        let helpers = outer.join("Contents/Helpers");
        std::fs::create_dir_all(&helpers).unwrap();
        let inner = signed_bundle(&helpers, "Inner", "/usr/bin/true");
        sign(&outer);
        assert_eq!(seal_check(&outer, &ad_hoc()), Ok(()));

        std::fs::write(inner.join("Contents/Resources/data.txt"), "edited").unwrap();
        let err = seal_check(&outer, &ad_hoc()).unwrap_err();
        assert!(err.contains("seal does not verify"), "{err}");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// A copy of a team-signed helper put into an app its attacker signed
    /// ad-hoc: the seal is intact, and even the app's identifier is right,
    /// but a keyd with a Team ID refuses it.
    #[test]
    fn a_team_refuses_an_ad_hoc_outer_bundle_however_intact_its_seal() {
        let dir = std::env::temp_dir().join(format!("keyd-forged-{}", std::process::id()));
        std::fs::remove_dir_all(&dir).ok();
        std::fs::create_dir_all(&dir).unwrap();
        let forged = unsigned_bundle(&dir, "Forged", "/usr/bin/true");
        let helpers = forged.join("Contents/Helpers");
        std::fs::create_dir_all(&helpers).unwrap();
        signed_bundle(&helpers, "Inner", "/usr/bin/true");
        let out = Command::new("codesign")
            .args([
                "-s",
                "-",
                "-f",
                "--timestamp=none",
                "-i",
                crate::paths::IDENTIFIER,
            ])
            .arg(&forged)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );

        assert_eq!(seal_check(&forged, &ad_hoc()), Ok(()));
        let err = seal_check(&forged, &of_team(code::bundle_requirement)).unwrap_err();
        assert!(
            err.contains("does not verify against `anchor apple generic"),
            "{err}"
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    /// A caller this test process stands in for: valid to an ad-hoc keyd,
    /// refused by one with a Team ID, which did not sign it.
    #[test]
    fn a_team_refuses_a_caller_it_did_not_sign() {
        let dir = std::env::temp_dir().join(format!("keyd-team-caller-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let sock = dir.join("k.sock");
        let listener = crate::platform::Listener::bind(&sock).unwrap();
        let _client = crate::platform::connect(&sock).unwrap();
        let conn = listener.accept().unwrap();
        let fd = match &conn.0 {
            Stream::Os(stream) => stream.as_raw_fd(),
            _ => unreachable!(),
        };

        let ad_hoc_keyd = inspect(fd, Ok(Requirement::new("always").unwrap()));
        assert!(ad_hoc_keyd.valid, "{:?}", ad_hoc_keyd.problems);
        let team_keyd = inspect(fd, Ok(of_team(code::caller_requirement)));
        assert!(!team_keyd.valid);
        assert!(
            team_keyd
                .problems
                .iter()
                .any(|p| p.contains("SecCodeCheckValidity")),
            "{:?}",
            team_keyd.problems
        );
        let unknown = inspect(fd, Err("no team".into()));
        assert!(!unknown.valid);
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn a_keyd_that_cannot_read_its_own_team_admits_no_one_under_install() {
        let caller = Caller {
            uid: Some(unsafe { libc::geteuid() }),
            path: Some(std::env::current_exe().unwrap()),
            valid: true,
            ..Caller::default()
        };
        let err = admit(Policy::Install, &Err("SecCodeCopySelf".into()), &caller).unwrap_err();
        assert!(err.contains("Team ID is unknown"), "{err}");
        assert!(admit(Policy::SameUser, &Err("SecCodeCopySelf".into()), &caller).is_ok());
    }

    /// The caller check against a real `tauri build` output:
    /// `KEYD_REAL_BUNDLE=<…/Oculus.app> cargo test --all-features -- --ignored
    /// a_built_app`. keyd's helper must find the app as its trust root, the
    /// app and CLI must get their roles, and the seal must verify.
    #[test]
    #[ignore = "needs a built Oculus.app in KEYD_REAL_BUNDLE"]
    fn a_built_app_admits_its_app_and_cli() {
        let app = PathBuf::from(std::env::var_os("KEYD_REAL_BUNDLE").expect("KEYD_REAL_BUNDLE"))
            .canonicalize()
            .unwrap();
        let helper = app
            .join("Contents/Helpers")
            .join(crate::paths::helper_app_name());
        let keyd = crate::paths::helper_program(&helper);
        assert!(keyd.is_file(), "{} is missing", keyd.display());
        assert_eq!(super::super::outermost_app(&keyd), Some(app.clone()));
        assert_eq!(role_in_bundle(&app, &app), Role::App);
        assert_eq!(
            role_in_bundle(&app, &app.join("Contents/MacOS/oculus")),
            Role::Cli
        );
        assert_eq!(role_in_bundle(&app, &helper), Role::Unknown);
        assert!(in_bundle(&app, &helper));
        assert_eq!(seal_check(&app, &ad_hoc()), Ok(()));
    }

    fn timed(label: &str, runs: usize, mut each: impl FnMut()) {
        let mut times: Vec<Duration> = (0..runs)
            .map(|_| {
                let start = Instant::now();
                each();
                start.elapsed()
            })
            .collect();
        times.sort();
        let ms = |d: Duration| d.as_secs_f64() * 1000.0;
        eprintln!(
            "{label}: {runs} runs, min {:.2} ms, median {:.2} ms, p95 {:.2} ms, max {:.2} ms",
            ms(times[0]),
            ms(times[runs / 2]),
            ms(times[runs * 95 / 100]),
            ms(times[runs - 1])
        );
    }

    /// What the strict policy costs a connection: `cargo test -- --ignored
    /// --nocapture what_the_caller_check_costs`. `seal_check` is the bundle
    /// half of `admit`; `inspect` is the caller half, here over a socket
    /// whose peer is a small C client built into a signed bundle (a copy of a
    /// system arm64e binary would not run).
    #[test]
    #[ignore = "a timing measurement, run by hand"]
    fn what_the_caller_check_costs_per_connection() {
        // Short, because a socket path is limited to 104 bytes.
        let dir = PathBuf::from(format!("/tmp/keyd-cost-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("client.c"),
            r#"#include <string.h>
#include <sys/socket.h>
#include <sys/un.h>
#include <unistd.h>
int main(int argc, char **argv) {
    struct sockaddr_un a;
    int s = socket(AF_UNIX, SOCK_STREAM, 0);
    memset(&a, 0, sizeof a);
    a.sun_family = AF_UNIX;
    strncpy(a.sun_path, argv[1], sizeof a.sun_path - 1);
    if (connect(s, (struct sockaddr *)&a, sizeof a)) return 1;
    pause();
    return 0;
}
"#,
        )
        .unwrap();
        let cc = Command::new("cc")
            .arg("-o")
            .arg(dir.join("client"))
            .arg(dir.join("client.c"))
            .status()
            .unwrap();
        assert!(cc.success());
        let bundle = signed_bundle(&dir, "Cost", dir.join("client").to_str().unwrap());
        timed("seal_check, one small executable", 200, || {
            seal_check(&bundle, &ad_hoc()).unwrap();
        });
        // A real, ad-hoc signed bundle for a size that means something:
        // KEYD_COST_BUNDLE=/path/Oculus.app.
        if let Some(real) = std::env::var_os("KEYD_COST_BUNDLE") {
            let real = PathBuf::from(real);
            timed("seal_check, KEYD_COST_BUNDLE", 50, || {
                seal_check(&real, &ad_hoc()).unwrap();
            });
        }

        let sock = dir.join("k.sock");
        let listeners = [crate::platform::Listener::bind(&sock).unwrap()];
        let accept = || {
            crate::platform::accept_any(&listeners, Duration::from_secs(10))
                .unwrap()
                .expect("the client never connected")
        };
        let client = || {
            Command::new(bundle.join("Contents/MacOS/Cost"))
                .arg(&sock)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .unwrap()
        };
        let fd_of = |conn: &Conn| match &conn.0 {
            Stream::Os(stream) => stream.as_raw_fd(),
            _ => unreachable!(),
        };

        // One long-lived peer, inspected over and over.
        let mut peer = client();
        let conn = accept();
        let fd = fd_of(&conn);
        let caller = inspect(fd, Requirement::new("always"));
        assert!(caller.valid, "{:?}", caller.problems);
        assert_eq!(
            caller.path.as_deref(),
            Some(bundle.canonicalize().unwrap().as_path())
        );
        timed("inspect, same peer", 200, || {
            inspect(fd, Requirement::new("always"));
        });
        peer.kill().ok();
        peer.wait().ok();

        // A new process for every connection, as keyd sees real callers; the
        // spawn and accept are outside the timed part.
        let mut fresh = Vec::new();
        for _ in 0..50 {
            let mut peer = client();
            let conn = accept();
            let start = Instant::now();
            let caller = inspect(fd_of(&conn), Requirement::new("always"));
            fresh.push(start.elapsed());
            assert!(caller.valid, "{:?}", caller.problems);
            peer.kill().ok();
            peer.wait().ok();
        }
        fresh.sort();
        eprintln!(
            "inspect, new peer each time: 50 runs, min {:.2} ms, median {:.2} ms, max {:.2} ms",
            fresh[0].as_secs_f64() * 1000.0,
            fresh[25].as_secs_f64() * 1000.0,
            fresh[49].as_secs_f64() * 1000.0
        );
        std::fs::remove_dir_all(&dir).ok();
    }
}

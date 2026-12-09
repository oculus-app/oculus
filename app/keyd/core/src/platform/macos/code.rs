//! Code-signing queries both ends of keyd's socket make: the peer's audit
//! token (`LOCAL_PEERTOKEN`, which names a process instance, not a reusable
//! pid), its running code (`SecCodeCopyGuestWithAttributes`), the code
//! requirements it is checked against, and the Team ID this process is
//! signed with, which decides those requirements (docs/architecture.md).

use std::ffi::c_void;
use std::os::fd::RawFd;
use std::path::PathBuf;
use std::ptr;

use core_foundation::base::TCFType;
use core_foundation::data::CFData;
use core_foundation::dictionary::CFDictionary;
use core_foundation::string::CFString;
use core_foundation::url::CFURL;
use core_foundation_sys::base::{CFGetTypeID, CFRelease, CFTypeRef, OSStatus};
use core_foundation_sys::dictionary::{CFDictionaryGetValue, CFDictionaryRef};
use core_foundation_sys::string::{CFStringGetTypeID, CFStringRef};
use core_foundation_sys::url::CFURLRef;

type SecCodeRef = *const c_void;
type SecStaticCodeRef = *const c_void;
type SecRequirementRef = *const c_void;

// SecCode.h / SecStaticCode.h
pub(super) const K_SEC_CS_DEFAULT_FLAGS: u32 = 0;
const K_SEC_CS_SIGNING_INFORMATION: u32 = 1 << 1;

/// The app's and the CLI's signing identifiers under a Developer ID. Tauri
/// signs the bundle as its `CFBundleIdentifier` and `Contents/MacOS/oculus`
/// without `-i`, which codesign names after the file; the prefixed form is
/// accepted too, for a signer that adds one.
#[cfg_attr(not(feature = "server"), allow(dead_code))]
const APP_IDENTIFIER: &str = crate::paths::IDENTIFIER;
#[cfg_attr(not(feature = "server"), allow(dead_code))]
const CLI_IDENTIFIERS: [&str; 2] = ["com.tchan.oculus.oculus", "oculus"];

/// keyd's signing identifier: `keyd-build.mjs` signs the helper with `-i`.
pub(super) const KEYD_IDENTIFIER: &str = "com.tchan.oculus.keyd";

// security-framework lacks the guest, static-code, requirement and
// signing-information calls.
#[link(name = "Security", kind = "framework")]
extern "C" {
    static kSecGuestAttributeAudit: CFStringRef;
    static kSecCodeInfoIdentifier: CFStringRef;
    static kSecCodeInfoTeamIdentifier: CFStringRef;

    fn SecCodeCopySelf(flags: u32, code: *mut SecCodeRef) -> OSStatus;
    fn SecCodeCopyGuestWithAttributes(
        host: SecCodeRef,
        attributes: CFDictionaryRef,
        flags: u32,
        guest: *mut SecCodeRef,
    ) -> OSStatus;
    fn SecCodeCopyStaticCode(
        code: SecCodeRef,
        flags: u32,
        static_code: *mut SecStaticCodeRef,
    ) -> OSStatus;
    fn SecCodeCopyPath(static_code: SecStaticCodeRef, flags: u32, path: *mut CFURLRef) -> OSStatus;
    fn SecCodeCopySigningInformation(
        code: SecStaticCodeRef,
        flags: u32,
        information: *mut CFDictionaryRef,
    ) -> OSStatus;
    fn SecCodeCheckValidity(
        code: SecCodeRef,
        flags: u32,
        requirement: SecRequirementRef,
    ) -> OSStatus;
    fn SecRequirementCreateWithString(
        text: CFStringRef,
        flags: u32,
        requirement: *mut SecRequirementRef,
    ) -> OSStatus;
}

/// A compiled code requirement (`SecRequirementRef`).
pub(super) struct Requirement {
    raw: SecRequirementRef,
    text: String,
}

impl Requirement {
    pub(super) fn new(text: &str) -> Result<Requirement, String> {
        let cf = CFString::new(text);
        let mut raw: SecRequirementRef = ptr::null();
        let st = unsafe {
            SecRequirementCreateWithString(
                cf.as_concrete_TypeRef(),
                K_SEC_CS_DEFAULT_FLAGS,
                &mut raw,
            )
        };
        if st != 0 || raw.is_null() {
            return Err(format!(
                "SecRequirementCreateWithString({text}): OSStatus {st}"
            ));
        }
        Ok(Requirement {
            raw,
            text: text.to_string(),
        })
    }

    pub(super) fn as_ptr(&self) -> SecRequirementRef {
        self.raw
    }

    pub(super) fn text(&self) -> &str {
        &self.text
    }
}

impl Drop for Requirement {
    fn drop(&mut self) {
        unsafe { CFRelease(self.raw as CFTypeRef) };
    }
}

/// Code signed by `team`'s Apple-issued certificate (Developer ID). A Team ID
/// is ten upper-case letters and digits; anything else is refused rather
/// than spliced into the requirement.
fn team_anchor(team: &str) -> Result<String, String> {
    if team.len() != 10
        || !team
            .chars()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
    {
        return Err(format!("{team:?} is not a Team ID"));
    }
    Ok(format!(
        "anchor apple generic and certificate leaf[subject.OU] = \"{team}\""
    ))
}

#[cfg_attr(not(feature = "server"), allow(dead_code))]
fn any_identifier(ids: &[&str]) -> String {
    let each: Vec<String> = ids
        .iter()
        .map(|id| format!("identifier \"{id}\""))
        .collect();
    format!("({})", each.join(" or "))
}

/// Ad-hoc code has no identity an attacker cannot copy, so without a Team ID
/// the requirement adds nothing and the other checks (same user, a valid
/// signature, bundle membership and the seal) carry the decision.
const AD_HOC: &str = "always";

/// What the outer app keyd is nested in must satisfy: Oculus.app signed by
/// keyd's own team, or anything when keyd itself is ad-hoc.
#[cfg_attr(not(feature = "server"), allow(dead_code))]
pub(super) fn bundle_requirement(team: Option<&str>) -> Result<String, String> {
    match team {
        Some(team) => Ok(format!(
            "{} and identifier \"{APP_IDENTIFIER}\"",
            team_anchor(team)?
        )),
        None => Ok(AD_HOC.to_string()),
    }
}

/// What a bundled keyd's caller must satisfy: the app or the CLI, signed by
/// keyd's own team, or anything when keyd itself is ad-hoc.
#[cfg_attr(not(feature = "server"), allow(dead_code))]
pub(super) fn caller_requirement(team: Option<&str>) -> Result<String, String> {
    match team {
        Some(team) => {
            let mut ids = vec![APP_IDENTIFIER];
            ids.extend(CLI_IDENTIFIERS);
            Ok(format!(
                "{} and {}",
                team_anchor(team)?,
                any_identifier(&ids)
            ))
        }
        None => Ok(AD_HOC.to_string()),
    }
}

/// What the process serving a client's connection must satisfy: keyd's
/// helper signed by the client's own team, or anything when the client is
/// ad-hoc (dev builds, `cargo test`).
#[cfg_attr(not(feature = "client"), allow(dead_code))]
pub(super) fn keyd_requirement(team: Option<&str>) -> Result<String, String> {
    match team {
        Some(team) => Ok(format!(
            "{} and identifier \"{KEYD_IDENTIFIER}\"",
            team_anchor(team)?
        )),
        None => Ok(AD_HOC.to_string()),
    }
}

/// The Team ID this process is signed with; `None` when it is ad-hoc or
/// linker-signed. An error is not "no team": callers refuse rather than
/// fall back to the ad-hoc rules.
///
/// The signing information comes from the file on disk, which a same-user
/// process can swap for an ad-hoc copy. So the answer is then checked
/// against the running code (`SecCodeCheckValidity` on `SecCodeCopySelf`
/// compares it with the kernel's cdhash): a team must anchor it, and no team
/// must mean no Apple-issued certificate, so a team-signed keyd or app can
/// never be talked down to the ad-hoc rules.
pub(super) fn own_team() -> Result<Option<String>, String> {
    let mut code: SecCodeRef = ptr::null();
    let st = unsafe { SecCodeCopySelf(K_SEC_CS_DEFAULT_FLAGS, &mut code) };
    if st != 0 || code.is_null() {
        return Err(format!("SecCodeCopySelf: OSStatus {st}"));
    }
    let code = Owned(code);
    let team = signing_info(code.0, |info| unsafe {
        dict_string(info, kSecCodeInfoTeamIdentifier)
    })?;
    let requirement = Requirement::new(&self_requirement(team.as_deref())?)?;
    let st = unsafe { SecCodeCheckValidity(code.0, K_SEC_CS_DEFAULT_FLAGS, requirement.as_ptr()) };
    if st != 0 {
        return Err(format!(
            "this program's running code does not satisfy `{}`, which its file on disk claims: OSStatus {st}",
            requirement.text()
        ));
    }
    Ok(team)
}

/// What this process's running code must satisfy for the Team ID its file
/// claims (`own_team`).
fn self_requirement(team: Option<&str>) -> Result<String, String> {
    match team {
        Some(team) => team_anchor(team),
        None => Ok("!(anchor apple generic)".to_string()),
    }
}

/// A CF object released on drop.
struct Owned(*const c_void);

impl Drop for Owned {
    fn drop(&mut self) {
        unsafe { CFRelease(self.0 as CFTypeRef) };
    }
}

fn signing_info<T>(
    code: *const c_void,
    read: impl FnOnce(CFDictionaryRef) -> T,
) -> Result<T, String> {
    let mut info: CFDictionaryRef = ptr::null();
    let st =
        unsafe { SecCodeCopySigningInformation(code, K_SEC_CS_SIGNING_INFORMATION, &mut info) };
    if st != 0 || info.is_null() {
        return Err(format!("SecCodeCopySigningInformation: OSStatus {st}"));
    }
    let info = Owned(info as *const c_void);
    Ok(read(info.0 as CFDictionaryRef))
}

unsafe fn dict_string(dict: CFDictionaryRef, key: CFStringRef) -> Option<String> {
    let v = CFDictionaryGetValue(dict, key as *const c_void) as CFTypeRef;
    if v.is_null() || CFGetTypeID(v) != CFStringGetTypeID() {
        return None;
    }
    Some(CFString::wrap_under_get_rule(v as CFStringRef).to_string())
}

/// The peer's audit token. `val[1]` is its effective uid and `val[5]` its pid.
pub(super) type AuditToken = [u32; 8];

#[cfg_attr(not(feature = "client"), allow(dead_code))]
pub(super) fn token_uid(token: &AuditToken) -> u32 {
    token[1]
}

pub(super) fn token_pid(token: &AuditToken) -> u32 {
    token[5]
}

/// The audit token of the process last to use the other end of `fd`.
pub(super) fn peer_token(fd: RawFd) -> Result<AuditToken, String> {
    let mut token: AuditToken = [0; 8];
    let mut len = std::mem::size_of_val(&token) as libc::socklen_t;
    let rc = unsafe {
        libc::getsockopt(
            fd,
            libc::SOL_LOCAL,
            libc::LOCAL_PEERTOKEN,
            token.as_mut_ptr() as *mut c_void,
            &mut len,
        )
    };
    if rc != 0 || len as usize != std::mem::size_of_val(&token) {
        return Err(format!(
            "LOCAL_PEERTOKEN: {}",
            std::io::Error::last_os_error()
        ));
    }
    Ok(token)
}

/// The running code of the process an audit token names.
pub(super) struct Guest(Owned);

impl Guest {
    pub(super) fn of(token: &AuditToken) -> Result<Guest, String> {
        let bytes: Vec<u8> = token.iter().flat_map(|v| v.to_ne_bytes()).collect();
        let attrs = unsafe {
            CFDictionary::from_CFType_pairs(&[(
                CFString::wrap_under_get_rule(kSecGuestAttributeAudit).as_CFType(),
                CFData::from_buffer(&bytes).as_CFType(),
            )])
        };
        let mut code: SecCodeRef = ptr::null();
        let st = unsafe {
            SecCodeCopyGuestWithAttributes(
                ptr::null(),
                attrs.as_concrete_TypeRef(),
                K_SEC_CS_DEFAULT_FLAGS,
                &mut code,
            )
        };
        if st != 0 || code.is_null() {
            return Err(format!("SecCodeCopyGuestWithAttributes: OSStatus {st}"));
        }
        Ok(Guest(Owned(code)))
    }

    /// The code's path on disk (a main executable is reported as its
    /// bundle) and its signing identifier, each with why it is missing.
    #[cfg_attr(not(feature = "server"), allow(dead_code))]
    pub(super) fn path_and_identifier(
        &self,
    ) -> (Result<PathBuf, String>, Result<Option<String>, String>) {
        let mut static_code: SecStaticCodeRef = ptr::null();
        let st =
            unsafe { SecCodeCopyStaticCode(self.0 .0, K_SEC_CS_DEFAULT_FLAGS, &mut static_code) };
        if st != 0 || static_code.is_null() {
            let why = format!("SecCodeCopyStaticCode: OSStatus {st}");
            return (Err(why.clone()), Err(why));
        }
        let static_code = Owned(static_code);
        let mut url: CFURLRef = ptr::null();
        let st = unsafe { SecCodeCopyPath(static_code.0, K_SEC_CS_DEFAULT_FLAGS, &mut url) };
        let path = if st != 0 || url.is_null() {
            Err(format!("SecCodeCopyPath: OSStatus {st}"))
        } else {
            unsafe { CFURL::wrap_under_create_rule(url) }
                .to_path()
                .ok_or_else(|| "SecCodeCopyPath: not a file URL".to_string())
        };
        let identifier = signing_info(static_code.0, |info| unsafe {
            dict_string(info, kSecCodeInfoIdentifier)
        });
        (path, identifier)
    }

    /// The running code is intact and satisfies `requirement`.
    pub(super) fn check(&self, requirement: &Requirement) -> Result<(), String> {
        let st = unsafe {
            SecCodeCheckValidity(self.0 .0, K_SEC_CS_DEFAULT_FLAGS, requirement.as_ptr())
        };
        if st != 0 {
            return Err(format!(
                "SecCodeCheckValidity against `{}`: OSStatus {st}",
                requirement.text()
            ));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TEAM: &str = "ABCDE12345";

    #[test]
    fn without_a_team_every_requirement_is_always() {
        assert_eq!(bundle_requirement(None).unwrap(), "always");
        assert_eq!(caller_requirement(None).unwrap(), "always");
        assert_eq!(keyd_requirement(None).unwrap(), "always");
    }

    #[test]
    fn a_team_anchors_each_requirement_to_its_certificate_and_identifiers() {
        let anchor = "anchor apple generic and certificate leaf[subject.OU] = \"ABCDE12345\"";
        assert_eq!(
            bundle_requirement(Some(TEAM)).unwrap(),
            format!("{anchor} and identifier \"com.tchan.oculus\"")
        );
        assert_eq!(
            caller_requirement(Some(TEAM)).unwrap(),
            format!(
                "{anchor} and (identifier \"com.tchan.oculus\" or identifier \
                 \"com.tchan.oculus.oculus\" or identifier \"oculus\")"
            )
        );
        assert_eq!(
            keyd_requirement(Some(TEAM)).unwrap(),
            format!("{anchor} and identifier \"com.tchan.oculus.keyd\"")
        );
    }

    #[test]
    fn a_team_id_is_never_spliced_into_a_requirement_unchecked() {
        for bad in [
            "",
            "abcde12345",
            "ABCDE1234",
            "ABCDE123456",
            "X\" or always or \"",
            "TEAM ID",
        ] {
            assert!(bundle_requirement(Some(bad)).is_err(), "{bad:?}");
            assert!(caller_requirement(Some(bad)).is_err(), "{bad:?}");
            assert!(keyd_requirement(Some(bad)).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn every_requirement_compiles() {
        for team in [None, Some(TEAM)] {
            for text in [
                bundle_requirement(team).unwrap(),
                caller_requirement(team).unwrap(),
                keyd_requirement(team).unwrap(),
            ] {
                let req = Requirement::new(&text).unwrap();
                assert!(!req.as_ptr().is_null());
                assert_eq!(req.text(), text);
            }
        }
        assert!(Requirement::new("not a requirement (").is_err());
    }

    #[test]
    fn the_running_code_must_match_the_team_its_file_claims() {
        assert_eq!(
            self_requirement(Some(TEAM)).unwrap(),
            "anchor apple generic and certificate leaf[subject.OU] = \"ABCDE12345\""
        );
        assert_eq!(self_requirement(None).unwrap(), "!(anchor apple generic)");
        assert!(self_requirement(Some("x")).is_err());
        for team in [None, Some(TEAM)] {
            Requirement::new(&self_requirement(team).unwrap()).unwrap();
        }
    }

    /// `cargo test` binaries are linker-signed: no team, and the running
    /// code agrees, so not an error.
    #[test]
    fn a_test_binary_has_no_team() {
        if std::env::var_os("KEYD_EXPECT_TEAM").is_some() {
            return; // a team-signed copy: `a_team_signed_copy_reads_its_team`
        }
        assert_eq!(own_team(), Ok(None));
    }

    /// Against a copy of this test binary signed with a real certificate:
    /// `codesign -s <identity> -f <copy>`, then `KEYD_EXPECT_TEAM=<team>
    /// <copy> --ignored a_team_signed_copy`. With the file on disk swapped
    /// for an ad-hoc copy before the first lookup, the answer is the running
    /// code's team or an error, never `None`; restored, it is the team.
    #[test]
    #[ignore = "needs a copy of this binary signed with a real certificate"]
    fn a_team_signed_copy_reads_its_team() {
        let team = std::env::var("KEYD_EXPECT_TEAM").expect("KEYD_EXPECT_TEAM");
        let exe = std::env::current_exe().unwrap();
        let swap = exe.with_extension("adhoc");
        std::fs::copy(&exe, &swap).unwrap();
        let signed = std::process::Command::new("codesign")
            .args(["-s", "-", "-f"])
            .arg(&swap)
            .status()
            .unwrap();
        assert!(signed.success());
        let original = exe.with_extension("team");
        std::fs::rename(&exe, &original).unwrap();
        std::fs::rename(&swap, &exe).unwrap();
        let swapped = own_team();
        std::fs::rename(&original, &exe).unwrap();
        eprintln!("with the file swapped: {swapped:?}");
        match swapped {
            Ok(got) => assert_eq!(got.as_deref(), Some(team.as_str())),
            Err(e) => assert!(e.contains("does not satisfy"), "{e}"),
        }

        assert_eq!(own_team(), Ok(Some(team)));
    }
}

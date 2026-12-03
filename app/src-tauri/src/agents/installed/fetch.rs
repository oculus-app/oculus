//! The repository's zip from codeload.github.com, which GitHub does not
//! count against the unsigned-in API limit; no API call is made. The body is
//! read into memory up to [`MAX_DOWNLOAD`], never further.

use std::io::Read;
use std::time::Duration;

use super::link::SourceRef;

pub const CODELOAD: &str = "https://codeload.github.com";
/// The largest download read.
pub const MAX_DOWNLOAD: u64 = 10 * 1024 * 1024;

/// The zip of `src` at its ref (`HEAD` without one), from `base`
/// ([`CODELOAD`]; a test passes its own server).
pub fn download(base: &str, src: &SourceRef) -> Result<Vec<u8>, String> {
    let git_ref = src.git_ref.as_deref().unwrap_or("HEAD");
    let url = format!(
        "{}/{}/{}/zip/{git_ref}",
        base.trim_end_matches('/'),
        src.owner,
        src.repo
    );
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(20))
        .timeout_read(Duration::from_secs(60))
        .build();
    let response = match agent.get(&url).call() {
        Ok(response) => response,
        Err(ureq::Error::Status(404, _)) => {
            return Err("This repository is private or does not exist.".into())
        }
        Err(ureq::Error::Status(code, _)) => {
            return Err(format!("GitHub answered {code} for this repository."))
        }
        Err(e) => return Err(format!("Could not reach GitHub: {e}")),
    };
    let mut body = Vec::new();
    response
        .into_reader()
        .take(MAX_DOWNLOAD + 1)
        .read_to_end(&mut body)
        .map_err(|e| format!("The download broke off: {e}"))?;
    if body.len() as u64 > MAX_DOWNLOAD {
        return Err("This repository's download is larger than 10 MiB.".into());
    }
    Ok(body)
}

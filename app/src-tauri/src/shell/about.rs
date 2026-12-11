//! Settings → About & Licenses: the app's version, its licence and the
//! third-party notices, compiled in from the repository root so the page
//! shows the same text the bundles ship beside the app.

use serde::Serialize;
use tauri::AppHandle;

const LICENSE: &str = include_str!("../../../../LICENSE");
const NOTICES: &str = include_str!("../../../../THIRD-PARTY-NOTICES.txt");

#[derive(Serialize)]
pub struct About {
    version: String,
    license: &'static str,
    notices: &'static str,
}

#[tauri::command]
pub fn app_about(app: AppHandle) -> About {
    About {
        version: app.package_info().version.to_string(),
        license: LICENSE,
        notices: NOTICES,
    }
}

#[cfg(test)]
mod tests {
    use super::{LICENSE, NOTICES};

    #[test]
    fn the_notices_cover_every_bundled_component_that_needs_one() {
        assert!(LICENSE.contains("Apache License"));
        for component in [
            "SIL OPEN FONT LICENSE Version 1.1",
            "Inter",
            "Manrope",
            "JetBrains Mono",
            "KaTeX",
            "whisper-cli",
            "llama-server",
            "ring",
            "ISC",
            "BSD 3-Clause",
            "highlight.js",
            "Redistributions in binary form must reproduce",
            "Community Data License Agreement",
            "webpki-roots",
            "Mozilla Public License 2.0",
            "section 3.2(a)",
            "wry",
            "VENDORED.md",
            "FFmpeg",
            "FFMPEG-SOURCE-OFFER.txt",
            "Permission is hereby granted",
        ] {
            assert!(NOTICES.contains(component), "notices miss {component}");
        }
    }
}

//! Launch Services through `NSWorkspace`, thread-safe since macOS 10.6:
//! objc2 asks no `MainThreadMarker` of `sharedWorkspace`, so this runs on a
//! blocking worker, inside its own autorelease pool.

use std::path::Path;

use objc2::rc::autoreleasepool;
use objc2_app_kit::NSWorkspace;
use objc2_foundation::{NSFileManager, NSString, NSURL};

/// The display name of the app that would open `path` ("Keynote"), or
/// `None` when none is registered for it.
pub(super) fn app_for(path: &Path) -> Option<String> {
    autoreleasepool(|_| {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        let app = NSWorkspace::sharedWorkspace().URLForApplicationToOpenURL(&url)?;
        let app = app.path()?;
        let name = NSFileManager::defaultManager()
            .displayNameAtPath(&app)
            .to_string();
        let name = name.strip_suffix(".app").unwrap_or(&name).trim();
        (!name.is_empty()).then(|| name.to_string())
    })
}

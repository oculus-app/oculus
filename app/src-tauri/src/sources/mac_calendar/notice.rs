//! Calendar's change notice. An observer on `EKEventStoreChangedNotification`
//! tells the frontend, which syncs the Mac's calendars a few seconds later
//! (docs/calendar.md, "When calendars sync"). `store::with_store` adds it the
//! first time the store is used with full access, so it never makes a store
//! or asks for access, and keeps it for the store's life. The CLI never binds
//! an app handle, so a notice there goes nowhere.

use std::ptr::NonNull;
use std::sync::OnceLock;

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::{NSObjectProtocol, ProtocolObject};
use objc2_event_kit::EKEventStoreChangedNotification;
use objc2_foundation::{NSNotification, NSNotificationCenter};
use tauri::{AppHandle, Emitter};

/// The Tauri event, `MAC_CALENDAR_CHANGED_EVENT` in the frontend.
pub const CHANGED_EVENT: &str = "mac-calendar-changed";

static APP: OnceLock<AppHandle> = OnceLock::new();

/// Bind once in app setup.
pub fn bind(app: AppHandle) {
    let _ = APP.set(app);
}

/// The observer's token; dropping it would not remove the observer, so it is
/// simply kept.
pub(super) type Observer = Retained<ProtocolObject<dyn NSObjectProtocol>>;

/// The observer the store keeps: it only emits.
pub(super) fn observe_store() -> Observer {
    observe(|| {
        if let Some(app) = APP.get() {
            app.emit(CHANGED_EVENT, ()).ok();
        }
    })
}

/// Calls `changed` on each notice, on whichever thread posts it (no queue):
/// it must do no EventKit work and take no lock on the store. The object is
/// nil, so the notice is heard whatever object posts it; `reset()` after a
/// failed batch keeps the same store, so either way it keeps firing.
fn observe(changed: impl Fn() + 'static) -> Observer {
    let block = RcBlock::new(move |_: NonNull<NSNotification>| changed());
    unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(EKEventStoreChangedNotification),
            None,
            None,
            &block,
        )
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    use super::*;

    #[test]
    fn a_notice_posted_on_another_thread_reaches_the_observer() {
        let heard = Arc::new(AtomicUsize::new(0));
        let count = heard.clone();
        let token = observe(move || {
            count.fetch_add(1, Ordering::SeqCst);
        });
        std::thread::spawn(|| unsafe {
            NSNotificationCenter::defaultCenter()
                .postNotificationName_object(EKEventStoreChangedNotification, None);
        })
        .join()
        .unwrap();
        let observer: &objc2::runtime::AnyObject = (*token).as_ref();
        unsafe { NSNotificationCenter::defaultCenter().removeObserver(observer) };
        unsafe {
            NSNotificationCenter::defaultCenter()
                .postNotificationName_object(EKEventStoreChangedNotification, None);
        }
        assert_eq!(heard.load(Ordering::SeqCst), 1);
    }
}

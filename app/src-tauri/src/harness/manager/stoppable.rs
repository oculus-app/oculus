//! One-off turns the app can stop: a chat widget's `ask`, by an id the app
//! chose (`widget_ask_cancel`), and a side window's, by its chat. Each id has
//! a slot for as long as its [`StopScope`] lives; stopping an id with no slot
//! does nothing, so a late Stop never leaks state.

use std::collections::HashMap;
use std::ops::Deref;
use std::sync::Arc;

use crate::harness::jobs::JobSelection;
use crate::harness::tutor::side::SideChat;

use super::handle::Handle;
use super::Harness;

/// The running turn under each id, and whether it was stopped.
#[derive(Default)]
pub(in crate::harness) struct Stoppable {
    slots: HashMap<u64, Slot>,
    /// Side window turns opened, which numbers their ids.
    sides: u64,
}

/// A side window turn's id has this bit; a widget's, a JavaScript number,
/// never does.
const SIDE: u64 = 1 << 63;

#[derive(Default)]
struct Slot {
    handle: Option<Handle>,
    stopped: bool,
    /// The side chat this turn answers.
    side: Option<SideChat>,
}

/// An open slot; dropping it frees the id.
pub struct StopScope<H: Deref<Target = Harness>> {
    harness: H,
    id: u64,
}

impl Harness {
    /// Opens `id`'s slot for the turns that follow. An id already open is an
    /// error rather than a second owner of its Stop.
    pub fn stop_scope(&self, id: u64) -> Result<StopScope<&Harness>, String> {
        let mut s = self.stoppable.lock().unwrap();
        if s.slots.contains_key(&id) {
            return Err(format!("request {id} is already running"));
        }
        s.slots.insert(id, Slot::default());
        Ok(StopScope { harness: self, id })
    }

    /// A slot for the next turn of `chat`'s window, owned, so it can open
    /// before the work that leads to the turn. One at a time: a chat whose
    /// turn has not been stopped is refused another.
    pub(in crate::harness) fn side_scope(
        self: &Arc<Self>,
        chat: SideChat,
    ) -> Result<StopScope<Arc<Self>>, String> {
        let mut s = self.stoppable.lock().unwrap();
        let busy = |slot: &Slot| !slot.stopped && slot.side.as_ref() == Some(&chat);
        if s.slots.values().any(busy) {
            return Err("this window is still answering".into());
        }
        s.sides += 1;
        let id = SIDE | s.sides;
        let slot = Slot {
            side: Some(chat),
            ..Slot::default()
        };
        s.slots.insert(id, slot);
        Ok(StopScope {
            harness: self.clone(),
            id,
        })
    }

    /// Stops the turn `chat`'s window waits for.
    pub(in crate::harness) fn stop_side(&self, chat: &SideChat) {
        self.stop_sides_where(|side| side == chat);
    }

    /// Stops the thread's side window turns about the questions from the row
    /// `from` on, which a rewind takes, or all of them, for a deleted thread.
    pub(in crate::harness) fn stop_sides(&self, thread_id: i64, from: Option<i64>) {
        self.stop_sides_where(|side| {
            side.thread_id == thread_id && from.is_none_or(|from| side.anchor >= from)
        });
    }

    fn stop_sides_where(&self, which: impl Fn(&SideChat) -> bool) {
        let ids: Vec<u64> = self
            .stoppable
            .lock()
            .unwrap()
            .slots
            .iter()
            .filter(|(_, slot)| slot.side.as_ref().is_some_and(&which))
            .map(|(id, _)| *id)
            .collect();
        for id in ids {
            self.stop_one_off(id);
        }
    }

    /// Stops `id`'s turn as fast as the provider allows (`Handle::cancel`)
    /// and keeps any later turn under it from starting. The handle stays in
    /// its slot, so a second Stop cancels again.
    pub fn stop_one_off(&self, id: u64) {
        let running = {
            let mut s = self.stoppable.lock().unwrap();
            let Some(slot) = s.slots.get_mut(&id) else {
                return;
            };
            slot.stopped = true;
            slot.handle.clone()
        };
        if let Some(h) = running {
            let _ = h.cancel();
        }
    }

    /// Every stoppable turn, on quit.
    pub(in crate::harness) fn stop_all_one_offs(&self) {
        let ids: Vec<u64> = self
            .stoppable
            .lock()
            .unwrap()
            .slots
            .keys()
            .copied()
            .collect();
        for id in ids {
            self.stop_one_off(id);
        }
    }
}

impl<H: Deref<Target = Harness>> StopScope<H> {
    pub fn stopped(&self) -> bool {
        self.harness
            .stoppable
            .lock()
            .unwrap()
            .slots
            .get(&self.id)
            .is_none_or(|s| s.stopped)
    }

    /// [`Harness::one_turn`] that this scope's Stop can end: None once
    /// stopped, before or during the turn.
    pub fn one_turn(
        &self,
        sel: &JobSelection,
        instructions: &str,
        agent: &'static str,
        prompt: &str,
    ) -> Result<Option<String>, String> {
        if self.stopped() {
            return Ok(None);
        }
        let turn = self.harness.one_off(sel, instructions, agent)?;
        let started = {
            let mut s = self.harness.stoppable.lock().unwrap();
            match s.slots.get_mut(&self.id) {
                Some(slot) if !slot.stopped => {
                    slot.handle = Some(turn.handle.clone());
                    true
                }
                _ => false,
            }
        };
        if !started {
            turn.close();
            return Ok(None);
        }
        let sent = turn.handle.send(prompt);
        // A server ignores an interrupt for a turn it has not started, so a
        // Stop that landed while the prompt went out is repeated here.
        if self.stopped() {
            let _ = turn.handle.cancel();
        }
        let reply = sent.map(|()| turn.wait(None, "answering"));
        turn.close();
        if let Some(slot) = self
            .harness
            .stoppable
            .lock()
            .unwrap()
            .slots
            .get_mut(&self.id)
        {
            slot.handle = None;
        }
        if self.stopped() {
            return Ok(None);
        }
        Ok(Some(reply?.answered()?.to_string()))
    }
}

impl<H: Deref<Target = Harness>> Drop for StopScope<H> {
    fn drop(&mut self) {
        self.harness
            .stoppable
            .lock()
            .unwrap()
            .slots
            .remove(&self.id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn chat(thread_id: i64, anchor: i64) -> SideChat {
        SideChat {
            thread_id,
            anchor,
            question: "q1".into(),
        }
    }

    fn harness() -> Arc<Harness> {
        Arc::new(Harness::new(std::path::PathBuf::from("/nonexistent")))
    }

    #[test]
    fn two_windows_run_at_once_and_one_window_runs_one_turn() {
        let h = harness();
        let first = h.side_scope(chat(1, 2)).unwrap();
        let second = h.side_scope(chat(1, 4)).unwrap();
        assert!(h.side_scope(chat(1, 2)).is_err(), "still answering");
        h.stop_side(&chat(1, 2));
        assert!(first.stopped());
        assert!(!second.stopped(), "its neighbour goes on");
        // Stopped, the window may ask again before the old turn has ended.
        let again = h.side_scope(chat(1, 2)).unwrap();
        drop(first);
        assert!(!again.stopped());
        drop(again);
        assert!(h.side_scope(chat(1, 2)).is_ok());
    }

    #[test]
    fn a_rewind_stops_the_removed_questions_and_a_delete_every_one() {
        let h = harness();
        let early = h.side_scope(chat(1, 2)).unwrap();
        let late = h.side_scope(chat(1, 4)).unwrap();
        let other = h.side_scope(chat(2, 9)).unwrap();
        let widget = h.stop_scope(1).unwrap();
        h.stop_sides(1, Some(3));
        assert!(!early.stopped() && late.stopped() && !other.stopped());
        h.stop_sides(1, None);
        assert!(early.stopped() && !other.stopped() && !widget.stopped());
    }

    #[test]
    fn a_stopped_scope_starts_no_turn() {
        let h = harness();
        let scope = h.side_scope(chat(1, 2)).unwrap();
        h.stop_side(&chat(1, 2));
        let selection = JobSelection {
            provider: crate::harness::Provider::Claude,
            model: String::new(),
            reasoning_effort: None,
        };
        let turn = scope.one_turn(&selection, "", crate::harness::opencode::SIDE_AGENT, "hi");
        assert_eq!(turn, Ok(None));
    }
}

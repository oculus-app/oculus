use super::{refused, rig, signed_out, SIGNED_OUT_SAYS};

#[test]
fn a_calendar_fetch_does_not_turn_a_dead_session_into_an_empty_calendar() {
    let r = rig(|_, _| refused(401, &[], b"{}", signed_out()));
    let err = crate::sources::calendar::fetch(&r.canvas, 1).unwrap_err();
    assert!(err.contains(SIGNED_OUT_SAYS), "{err}");
}

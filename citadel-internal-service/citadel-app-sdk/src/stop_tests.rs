use super::*;
use crate::abi::tests::Fake;
use crate::rt::tests::ctx;
use crate::rt::{event_with, free_bytes, init_with};
use crate::{AppContext, AppEvent, CloseContext, CloseReason, InitFailure, SuspendReason};
use citadel_app_sdk_types::{decode, Bytes, Suspension};

/// An app that says what its one line of text says.
struct Note(String);

impl App for Note {
    fn init(_: AppContext) -> Result<Self, InitFailure> {
        Ok(Note(String::new()))
    }
    fn start_from(_: AppContext, from: Suspension) -> Result<Self, InitFailure> {
        if from.kept.version != 1 {
            return Err(InitFailure::CANNOT_READ);
        }
        Ok(Note(String::from_utf8(from.kept.bytes.0).unwrap()))
    }
    fn event(&mut self, event: AppEvent) {
        if let AppEvent::UiAction { id } = event {
            self.0 = id;
        }
    }
    fn suspend(&mut self, _: SuspendReason) {}
    fn resume(&mut self) {}
    fn can_cleanly_stop(&self) -> Result<bool, StopError> {
        match self.0.as_str() {
            "broken" => Err(StopError("broken".into())),
            text => Ok(text.is_empty()),
        }
    }
    fn get_suspension_tooltip(&self) -> String {
        format!("{} not saved", self.0)
    }
    fn suspension_state(&mut self) -> Result<Kept, StopError> {
        Ok(Kept {
            version: 1,
            bytes: Bytes(self.0.clone().into_bytes()),
        })
    }
    fn close(&mut self, _: &CloseContext, _: CloseReason) {}
}

/// An app written before there was suspension.
struct Plain;
impl App for Plain {
    fn init(_: AppContext) -> Result<Self, InitFailure> {
        Ok(Plain)
    }
    fn event(&mut self, _: AppEvent) {}
    fn suspend(&mut self, _: SuspendReason) {}
    fn resume(&mut self) {}
    fn close(&mut self, _: &CloseContext, _: CloseReason) {}
}

fn from(version: u32, text: &[u8]) -> Vec<u8> {
    #[derive(serde::Serialize)]
    struct Resumed {
        #[serde(flatten)]
        ctx: AppContext,
        suspension: Suspension,
    }
    let ctx: AppContext = decode(&ctx("en")).unwrap();
    let suspension = Suspension {
        kept: Kept {
            version,
            bytes: Bytes(text.to_vec()),
        },
        app_version: "0".into(),
    };
    encode(&Resumed { ctx, suspension })
}

fn started<A: App>(context: &[u8]) -> Slot<A> {
    let slot = Slot::<A>::new();
    assert_eq!(init_with(&slot, &Fake::default(), context), 0);
    slot
}

fn typed(slot: &Slot<Note>, text: &str) {
    event_with(
        slot,
        &Fake::default(),
        AppEvent::UiAction { id: text.into() },
    );
}

#[test]
fn an_app_with_nothing_to_lose_stops_clean() {
    let answer = stop_with(&started::<Note>(&ctx("en")), &Fake::default());
    assert!(answer.clean && answer.kept.is_none() && answer.failed.is_none());
}

#[test]
fn an_app_that_says_nothing_of_it_stops_clean_and_starts_from_nothing() {
    assert!(stop_with(&started::<Plain>(&ctx("en")), &Fake::default()).clean);
    let code = init_with(&Slot::<Plain>::new(), &Fake::default(), &from(1, b"x"));
    assert_eq!(code, 3);
}

#[test]
fn one_with_something_to_lose_hands_it_over_and_starts_from_it() {
    let slot = started::<Note>(&ctx("en"));
    typed(&slot, "milk");
    let answer = stop_with(&slot, &Fake::default());
    assert!(!answer.clean);
    assert_eq!(answer.tooltip, "milk not saved");
    let kept = answer.kept.unwrap();
    let again = started::<Note>(&from(kept.version, &kept.bytes.0));
    assert_eq!(again.app.borrow().as_ref().unwrap().0, "milk");
}

#[test]
fn one_that_cannot_say_still_hands_over_what_it_has() {
    let slot = started::<Note>(&ctx("en"));
    typed(&slot, "broken");
    let answer = stop_with(&slot, &Fake::default());
    assert_eq!(answer.failed.as_deref(), Some("broken"));
    assert!(!answer.clean && answer.kept.is_some());
}

#[test]
fn what_it_cannot_read_is_said_with_its_own_code() {
    let code = init_with(&Slot::<Note>::new(), &Fake::default(), &from(9, b"x"));
    assert_eq!(code, 3);
}

#[test]
fn an_app_that_is_not_running_has_no_answer() {
    assert!(stop_with(&Slot::<Note>::new(), &Fake::default())
        .failed
        .is_some());
}

#[test]
fn the_answer_is_handed_over_with_its_length_before_it() {
    let answer = failed("x");
    let ptr = handed_over(&answer).unwrap();
    // SAFETY: the buffer is its length's four bytes and that many more.
    unsafe {
        let mut head = [0u8; 4];
        core::ptr::copy_nonoverlapping(ptr, head.as_mut_ptr(), 4);
        let len = u32::from_le_bytes(head) as usize;
        let body = core::slice::from_raw_parts(ptr.add(4), len).to_vec();
        assert_eq!(decode::<StopAnswer>(&body).unwrap(), answer);
        free_bytes(ptr, 4 + len as i32);
    }
}

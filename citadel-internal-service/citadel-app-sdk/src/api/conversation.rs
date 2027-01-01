//! `conversation` (`ui.conversation`): describe a conversation and the page draws it, with the
//! chat's own list and composer. What the person does arrives as `AppEvent::Conversation`.
//! An older host refuses a module that calls this: see `AppContext::has_conversation`.

use crate::{call, Pending};
pub use citadel_app_sdk_types::calls::conversation::*;

pub fn show(face: ConversationFace) -> Pending<()> {
    call(&ConversationShow { face, look: None })
}

/// [`show`], dressed. Only for a host with `AppContext::has_look`: an older one draws the face
/// plain, without the title, the sections and the action the look carries.
pub fn show_with(face: ConversationFace, look: ConversationLook) -> Pending<()> {
    let look = Some(Box::new(look));
    call(&ConversationShow { face, look })
}

/// Add or replace `put` by id, and remove `gone`.
pub fn rows(put: Vec<ConversationRow>, gone: Vec<String>) -> Pending<()> {
    call(&ConversationRows { put, gone })
}

/// Answer a `ConversationEvent::Send`; `refused` says why it was not taken.
pub fn answer(send: u32, refused: Option<String>) -> Pending<()> {
    call(&ConversationAnswer { send, refused })
}

/// Back to the app's canvas; the page forgets the rows.
pub fn hide() -> Pending<()> {
    call(&ConversationHide {})
}

//! What a note asks to be done: shown, read, saved, or said.

use citadel_app_sdk_types::calls::{DialogAction, TextShow, TextState};

/// "Try again" beside "Not saved".
pub const AGAIN: &str = "again";

#[derive(Clone, Debug, PartialEq)]
pub enum Do {
    Show(TextShow),
    /// Read the field; `Note::read` is told what it holds.
    Read,
    Save {
        file: u32,
        base: String,
        bytes: Vec<u8>,
    },
    Mark(TextState),
}

pub(crate) fn unsaved(why: String, actions: &[(&str, &str)]) -> Do {
    let actions = actions.iter().map(|(id, label)| DialogAction {
        id: (*id).into(),
        label: (*label).into(),
    });
    Do::Mark(TextState::Unsaved {
        why,
        actions: actions.collect(),
    })
}

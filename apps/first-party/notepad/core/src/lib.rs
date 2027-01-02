//! What Notepad decides, pure: how a file's bytes are the text a person sees and back
//! ([`text_file`]), what is saved when
//! ([`note`]), and what is left where it cannot be ([`note_stop`]). The app crate performs it.

pub mod act;
pub mod menus;
pub mod note;
pub mod note_elsewhere;
pub mod note_fresh;
pub mod note_shown;
pub mod note_stop;
pub mod text_file;

#[cfg(test)]
mod note_conflict_tests;
#[cfg(test)]
mod note_fresh_tests;
#[cfg(test)]
mod note_stop_tests;
#[cfg(test)]
mod note_tests;
#[cfg(test)]
mod text_file_tests;

/// The largest file Notepad opens or saves: its manifest's `opens.max_bytes`.
pub const MAX_FILE_BYTES: u32 = 1024 * 1024;

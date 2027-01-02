//! Whether a note's window can close with nothing lost, and what it leaves where it cannot.
//!
//! What is handed over is the text itself, so a person who saves it as a file reads it; a note of
//! a file has the version it is typed over after it, behind a NUL.

use crate::note::{Note, Step};
use citadel_app_sdk_types::calls::TextDraft;
use citadel_app_sdk_types::suspension::Kept;
use citadel_app_sdk_types::Bytes;

/// A note in no file: its text.
const FRESH: u32 = 1;
/// A note of a file: its text, a NUL, and the version it is typed over.
const OF_FILE: u32 = 2;

/// What an earlier window left: `base` is None where it was in no file.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Left {
    pub text: String,
    pub base: Option<String>,
}

impl Left {
    /// None when it is not something this release reads.
    pub fn read(kept: &Kept) -> Option<Left> {
        let whole = std::str::from_utf8(&kept.bytes.0).ok()?;
        let (text, base) = match kept.version {
            FRESH => (whole, None),
            OF_FILE => whole.rsplit_once('\0').map(|(t, b)| (t, Some(b)))?,
            _ => return None,
        };
        Some(Left {
            text: text.into(),
            base: base.map(Into::into),
        })
    }
}

impl Note {
    /// The note's file is open again: what was left is shown over it, or asked about.
    pub fn with_left(mut self, left: Left) -> Note {
        self.keeps = true;
        self.left = Some(TextDraft {
            text: left.text,
            base: left.base.unwrap_or_default(),
        });
        self
    }

    pub fn can_stop(&self) -> bool {
        let typing = matches!(self.step, Step::Reading | Step::Opening { again: true });
        if self.unread || typing {
            return false;
        }
        if self.fresh {
            return self.typed.is_empty();
        }
        let settled = matches!(self.step, Step::Rest | Step::Opening { .. });
        self.saves.is_none() || (settled && self.left.is_none() && self.typed == self.saved)
    }

    pub fn kept(&self) -> Kept {
        let (version, whole) = if self.fresh {
            (FRESH, self.typed.clone())
        } else {
            let typed = self.left.as_ref().map_or(&self.typed, |l| &l.text);
            (OF_FILE, format!("{typed}\0{}", self.rev()))
        };
        Kept {
            version,
            bytes: Bytes(whole.into_bytes()),
        }
    }

    /// "3 lines not saved".
    pub fn not_saved(&self) -> String {
        match changed_lines(&self.saved, &self.typed) {
            1 => "1 line not saved".into(),
            n => format!("{n} lines not saved"),
        }
    }
}

/// The lines between what both begin and end with; of a cut, the one it is in.
fn changed_lines(saved: &str, typed: &str) -> usize {
    let (old, new): (Vec<&str>, Vec<&str>) = (saved.lines().collect(), typed.lines().collect());
    let same = |pairs: usize, at: &dyn Fn(usize) -> bool| (0..pairs).take_while(|i| at(*i)).count();
    let short = old.len().min(new.len());
    let before = same(short, &|i| old[i] == new[i]);
    let after = same(short - before, &|i| {
        old[old.len() - 1 - i] == new[new.len() - 1 - i]
    });
    (new.len() - before - after).max(1)
}

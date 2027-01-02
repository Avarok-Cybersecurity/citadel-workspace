//! The file of an open note became another one: somewhere else it was saved, or here a save found
//! it changed. A note nobody types in follows; where somebody does, the person chooses.

use crate::act::{unsaved, Do, AGAIN};
use crate::note::{Note, Step};
use crate::text_file::TextFile;
use citadel_app_sdk_types::calls::TextState;

/// Saves what is typed here over what the file became.
pub const KEEP_MINE: &str = "keep-mine";
/// Shows what the file became, instead of what is typed here.
pub const TAKE_THEIRS: &str = "take-theirs";

impl Note {
    pub(crate) fn ask(&mut self, rev: String, theirs: TextFile) -> Vec<Do> {
        self.step = Step::Asked { rev, theirs };
        let why = "This file was changed somewhere else while you wrote here.";
        let choices = [
            (KEEP_MINE, "Keep this text"),
            (TAKE_THEIRS, "Show the other"),
        ];
        vec![unsaved(why.into(), &choices)]
    }

    /// The file was saved from somewhere else. A note nobody is typing in follows it at once; the
    /// field refuses it where somebody is, and their next save asks.
    pub fn changed_elsewhere(&mut self, rev: String, bytes: &[u8]) -> Vec<Do> {
        let theirs = TextFile::read(bytes);
        match &self.step {
            Step::Asked { .. } => self.ask(rev, theirs),
            Step::Rest if theirs.problem.is_none() && rev != self.rev() => {
                self.follow(rev, theirs, Some(self.saved_revision))
            }
            _ => Vec::new(),
        }
    }

    fn follow(&mut self, rev: String, theirs: TextFile, only_at: Option<u32>) -> Vec<Do> {
        let mut show = self.show(theirs.text.clone(), None, rev.clone());
        show.only_at = only_at;
        self.step = Step::Following {
            rev,
            theirs,
            again: false,
        };
        vec![Do::Show(show)]
    }

    /// The person pressed an action beside "Not saved".
    pub fn pressed(&mut self, action: &str) -> Vec<Do> {
        match (action, std::mem::replace(&mut self.step, Step::Rest)) {
            (AGAIN, Step::Rest) if self.fresh => self.save(),
            (AGAIN, Step::Rest) => self.changed(),
            (KEEP_MINE, Step::Asked { rev, theirs }) => {
                self.now_at(rev, theirs.text);
                let read = self.changed();
                [vec![Do::Mark(TextState::Saving)], read].concat()
            }
            (TAKE_THEIRS, Step::Asked { rev, theirs }) => {
                let marked = Do::Mark(TextState::Saving);
                [vec![marked], self.follow(rev, theirs, None)].concat()
            }
            (_, step) => {
                self.step = step;
                Vec::new()
            }
        }
    }
}

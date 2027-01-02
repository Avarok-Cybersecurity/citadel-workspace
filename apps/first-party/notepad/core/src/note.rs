//! One open note: what is saved, when, and what happens when the file changed elsewhere meanwhile.
//! Each thing that happens answers with what to do about it, in order.
//!
//! A save names the version it was typed over. Where the file is another one by then, nothing is
//! written and the person chooses: one window never writes over the other without being asked.

use crate::act::{unsaved, Do, AGAIN};
use crate::text_file::{Form, TextFile};
use crate::MAX_FILE_BYTES;
use citadel_app_sdk_types::calls::{
    OpenedFileSaved, OpenedFileSaves, TextDraft, TextKeep, TextShow, TextState, TextValue,
};

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Step {
    /// Waiting for the field to show the file; `again` when somebody typed in it before its answer.
    Opening { again: bool },
    /// Waiting for the field to show what the file became: until it has, this note is still typed
    /// over the version before, and `again` says somebody typed.
    Following {
        rev: String,
        theirs: TextFile,
        again: bool,
    },
    /// Everything typed so far is saved, or nothing was.
    Rest,
    /// Waiting for the field's text, to save it.
    Reading,
    /// Waiting for `revision` to be saved; `again` when more was typed meanwhile.
    Saving {
        revision: u32,
        text: String,
        again: bool,
    },
    /// Waiting for the person to name the file `text` goes to; `again` as above.
    Naming {
        revision: u32,
        text: String,
        again: bool,
    },
    /// The file became `theirs`; the person has not chosen yet.
    Asked { rev: String, theirs: TextFile },
}

pub struct Note {
    pub(crate) name: String,
    /// None where it can only be read.
    pub(crate) saves: Option<OpenedFileSaves>,
    pub(crate) form: Form,
    /// The text of the version this note is typed over.
    pub(crate) saved: String,
    pub(crate) saved_revision: u32,
    pub(crate) step: Step,
    /// What the field held when it was last read.
    pub(crate) typed: String,
    /// The field holds something that could not be read: it is over the limit.
    pub(crate) unread: bool,
    /// In no file yet, and written in all the same.
    pub(crate) fresh: bool,
    /// The person asked for a name, and the field is read first.
    pub(crate) wants_name: bool,
    /// The host holds something of this note, which has to stay true.
    pub(crate) keeps: bool,
    /// What an earlier window on this file left unsaved.
    pub(crate) left: Option<TextDraft>,
}

impl Note {
    pub fn open(name: &str, bytes: &[u8], saves: Option<OpenedFileSaves>) -> (Note, Vec<Do>) {
        let file = TextFile::read(bytes);
        let read_only = file.problem.or(if saves.is_none() {
            Some("Save a copy to your files to write in it.")
        } else {
            None
        });
        let note = Note {
            name: name.into(),
            typed: file.text.clone(),
            unread: false,
            fresh: false,
            wants_name: false,
            keeps: false,
            left: None,
            saves: saves.filter(|_| read_only.is_none()),
            form: file.form,
            saved: file.text,
            saved_revision: 0,
            step: Step::Opening { again: false },
        };
        let show = note.show(note.saved.clone(), read_only, note.rev());
        (note, vec![Do::Show(show)])
    }

    pub(crate) fn rev(&self) -> String {
        let rev = self.saves.as_ref().map(|s| s.rev.clone());
        rev.unwrap_or_default()
    }

    /// `base`: the version `text` is typed over.
    pub(crate) fn show(&self, text: String, read_only: Option<&str>, base: String) -> TextShow {
        TextShow {
            label: format!("Text of {}", self.name),
            text,
            placeholder: if read_only.is_some() {
                ""
            } else {
                "Write here"
            }
            .into(),
            read_only: read_only.map(Into::into),
            max_bytes: MAX_FILE_BYTES,
            keep: self.saves.as_ref().map(|s| TextKeep {
                name: s.name.clone(),
                base,
            }),
            only_at: None,
        }
    }

    pub(crate) fn is_saved(&self, revision: u32) -> TextState {
        TextState::Saved {
            revision,
            base: self.rev(),
        }
    }

    /// It is saved, and what the host holds of it says so too.
    pub(crate) fn marked(&self, revision: u32) -> Vec<Do> {
        let kept = self.keeps.then(|| Do::Keep(self.kept()));
        [Do::Mark(self.is_saved(revision))]
            .into_iter()
            .chain(kept)
            .collect()
    }

    /// The person typed and rests.
    pub fn changed(&mut self) -> Vec<Do> {
        match &mut self.step {
            Step::Rest => {
                self.step = Step::Reading;
                vec![Do::Read]
            }
            Step::Opening { again }
            | Step::Saving { again, .. }
            | Step::Following { again, .. }
            | Step::Naming { again, .. } => {
                *again = true;
                Vec::new()
            }
            Step::Reading | Step::Asked { .. } => Vec::new(),
        }
    }

    /// The note is closing: whatever is typed is saved, if there is still a way to.
    pub fn closing(&mut self) -> Vec<Do> {
        if self.saves.is_none() {
            return Vec::new();
        }
        self.changed()
    }

    /// What the field holds; None when it could not be read (it is over the limit, which the page
    /// says itself).
    pub fn read(&mut self, value: Option<TextValue>) -> Vec<Do> {
        if self.step != Step::Reading {
            return Vec::new();
        }
        self.step = Step::Rest;
        self.unread = value.is_none();
        let Some(TextValue { revision, text }) = value else {
            self.wants_name = false;
            return Vec::new();
        };
        self.typed.clone_from(&text);
        if self.fresh {
            return self.fresh_read(revision, text);
        }
        let Some(saves) = &self.saves else {
            return Vec::new();
        };
        if text == self.saved {
            self.saved_revision = revision;
            return self.marked(revision);
        }
        let bytes = self.form.write(&text);
        if bytes.len() > MAX_FILE_BYTES as usize {
            let why = "With its line ends it is over 1 MB, the most Notepad saves.";
            return vec![unsaved(why.into(), &[])];
        }
        let save = Do::Save {
            file: saves.file,
            base: saves.rev.clone(),
            bytes,
        };
        self.step = Step::Saving {
            revision,
            text,
            again: false,
        };
        vec![Do::Mark(TextState::Saving), save]
    }

    /// What became of the save; `Err` says why it was not made.
    pub fn answered(&mut self, answer: Result<OpenedFileSaved, String>) -> Vec<Do> {
        let step = std::mem::replace(&mut self.step, Step::Rest);
        let Step::Saving {
            revision,
            text,
            again,
        } = step
        else {
            self.step = step;
            return Vec::new();
        };
        match answer {
            Err(why) => vec![unsaved(why, &[(AGAIN, "Try again")])],
            Ok(OpenedFileSaved::Saved { rev }) => {
                self.now_at(rev, text);
                self.saved_revision = revision;
                let marked = self.marked(revision);
                let more = if again { self.changed() } else { Vec::new() };
                [marked, more].concat()
            }
            Ok(OpenedFileSaved::Changed { rev, bytes }) => {
                let theirs = TextFile::read(&bytes.0);
                if theirs.text == text {
                    self.now_at(rev, text);
                    self.saved_revision = revision;
                    return self.marked(revision);
                }
                self.ask(rev, theirs)
            }
        }
    }

    pub(crate) fn now_at(&mut self, rev: String, text: String) {
        self.saved = text;
        if let Some(saves) = &mut self.saves {
            saves.rev = rev;
        }
    }
}

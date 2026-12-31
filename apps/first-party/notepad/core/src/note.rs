//! One open note: what is saved, when, and what happens when the file changed elsewhere meanwhile.
//! Each thing that happens answers with what to do about it, in order.
//!
//! A save names the version it was typed over. Where the file is another one by then, nothing is
//! written and the person chooses: one window never writes over the other without being asked.

use crate::act::{unsaved, Do, AGAIN};
use crate::text_file::{Form, TextFile};
use crate::MAX_FILE_BYTES;
use citadel_app_sdk_types::calls::{
    OpenedFileSaved, OpenedFileSaves, TextKeep, TextShow, TextShown, TextState, TextValue,
};

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum Step {
    /// Waiting for the field to show the file.
    Opening,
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
    /// The file became `theirs`; the person has not chosen yet.
    Asked { rev: String, theirs: TextFile },
}

pub struct Note {
    name: String,
    /// None where it can only be read.
    pub(crate) saves: Option<OpenedFileSaves>,
    pub(crate) form: Form,
    /// The text of the version this note is typed over.
    saved: String,
    pub(crate) saved_revision: u32,
    pub(crate) step: Step,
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
            saves: saves.filter(|_| read_only.is_none()),
            form: file.form,
            saved: file.text,
            saved_revision: 0,
            step: Step::Opening,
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

    /// What became of a `Do::Show`: None when the field refused it, because somebody types in it.
    pub fn shown(&mut self, shown: Option<TextShown>) -> Vec<Do> {
        match std::mem::replace(&mut self.step, Step::Rest) {
            Step::Opening => shown.map_or_else(Vec::new, |s| self.opened(s)),
            Step::Following { rev, theirs, again } => {
                let took = shown.is_some();
                if let Some(shown) = shown {
                    self.form = theirs.form;
                    self.now_at(rev, theirs.text);
                    self.saved_revision = shown.revision;
                }
                if again {
                    return self.changed();
                }
                took.then(|| Do::Mark(self.is_saved(self.saved_revision)))
                    .into_iter()
                    .collect()
            }
            step => {
                self.step = step;
                Vec::new()
            }
        }
    }

    /// The field shows the file, and says what was typed in it before and never saved.
    fn opened(&mut self, shown: TextShown) -> Vec<Do> {
        self.saved_revision = shown.revision;
        let (Some(draft), Some(_)) = (shown.draft, &self.saves) else {
            return Vec::new();
        };
        if draft.text == self.saved {
            return vec![Do::Mark(self.is_saved(shown.revision))];
        }
        let over_this = draft.base == self.rev();
        let mine = Do::Show(self.show(draft.text, None, draft.base));
        if over_this {
            self.step = Step::Reading;
            return vec![mine, Do::Mark(TextState::Saving), Do::Read];
        }
        let theirs = TextFile {
            text: self.saved.clone(),
            form: self.form,
            problem: None,
        };
        [vec![mine], self.ask(self.rev(), theirs)].concat()
    }

    pub(crate) fn is_saved(&self, revision: u32) -> TextState {
        TextState::Saved {
            revision,
            base: self.rev(),
        }
    }

    /// The person typed and rests.
    pub fn changed(&mut self) -> Vec<Do> {
        match &mut self.step {
            Step::Rest => {
                self.step = Step::Reading;
                vec![Do::Read]
            }
            Step::Saving { again, .. } | Step::Following { again, .. } => {
                *again = true;
                Vec::new()
            }
            Step::Opening | Step::Reading | Step::Asked { .. } => Vec::new(),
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
        let (Step::Reading, Some(saves)) = (&self.step, &self.saves) else {
            return Vec::new();
        };
        self.step = Step::Rest;
        let Some(TextValue { revision, text }) = value else {
            return Vec::new();
        };
        if text == self.saved {
            self.saved_revision = revision;
            return vec![Do::Mark(self.is_saved(revision))];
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
                let marked = Do::Mark(self.is_saved(revision));
                let more = if again { self.changed() } else { Vec::new() };
                [vec![marked], more].concat()
            }
            Ok(OpenedFileSaved::Changed { rev, bytes }) => {
                let theirs = TextFile::read(&bytes.0);
                if theirs.text == text {
                    self.now_at(rev, text);
                    self.saved_revision = revision;
                    return vec![Do::Mark(self.is_saved(revision))];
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

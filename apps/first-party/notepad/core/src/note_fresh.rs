//! A note that is in no file yet. It is written in like any other and kept by the host as it is
//! typed; saving it asks for a name, and from then on it is an ordinary file's note.

use crate::act::{unsaved, Do, AGAIN};
use crate::note::{Note, Step};
use citadel_app_sdk_types::calls::{NewFileSaved, TextDraft, TextKeep, TextShow, TextState};

/// Of a note's window, and of the file where its text suggests nothing.
pub const UNTITLED: &str = "Untitled";
/// The extension of a new note.
pub const EXTENSION: &str = "txt";
/// What the page keeps of its field is this window's own.
const KEPT_AS: &str = "untitled";
/// Characters of a suggested name.
const NAME_CHARS: usize = 40;

impl Note {
    /// `text`: what an earlier window left of it; empty for a new one.
    pub fn fresh(text: String) -> (Note, Vec<Do>) {
        let (mut note, _) = Note::open(UNTITLED, b"", None);
        note.fresh = true;
        note.keeps = !text.is_empty();
        note.typed.clone_from(&text);
        let show = note.show_fresh(text);
        (note, vec![Do::Show(show)])
    }

    /// Whether it is in no file.
    pub fn is_fresh(&self) -> bool {
        self.fresh
    }

    /// What it is called before it has a file.
    pub fn first_words(&self) -> String {
        suggested(&self.typed)
    }

    fn show_fresh(&self, text: String) -> TextShow {
        let mut show = self.show(text, None, String::new());
        show.keep = Some(TextKeep {
            name: KEPT_AS.into(),
            base: String::new(),
        });
        show
    }

    /// The field shows it; what it kept itself is newer than what was handed over.
    pub(crate) fn fresh_shown(&mut self, draft: Option<TextDraft>) -> Vec<Do> {
        let Some(draft) = draft.filter(|d| d.text != self.typed) else {
            return vec![self.is_new()];
        };
        self.typed.clone_from(&draft.text);
        self.keeps = true;
        let show = Do::Show(self.show_fresh(draft.text));
        vec![show, self.is_new(), Do::Keep(self.kept())]
    }

    fn is_new(&self) -> Do {
        let said = if self.typed.is_empty() {
            "New note"
        } else {
            "Not saved yet"
        };
        Do::Mark(TextState::New { said: said.into() })
    }

    pub(crate) fn fresh_read(&mut self, revision: u32, text: String) -> Vec<Do> {
        self.keeps |= !text.is_empty();
        let kept = self.keeps.then(|| Do::Keep(self.kept()));
        let mut next: Vec<Do> = [self.is_new()].into_iter().chain(kept).collect();
        if std::mem::take(&mut self.wants_name) {
            next.push(Do::SaveNew {
                name: suggested(&text),
                bytes: self.form.write(&text),
            });
            self.step = Step::Naming {
                revision,
                text,
                again: false,
            };
        }
        next
    }

    /// The person asks for it to be saved now.
    pub fn save(&mut self) -> Vec<Do> {
        if !self.fresh {
            return self.closing();
        }
        if matches!(self.step, Step::Naming { .. }) {
            return Vec::new();
        }
        self.wants_name = true;
        self.changed()
    }

    /// What became of a `Do::SaveNew`; `Err` says why it was not made.
    pub fn named(&mut self, answer: Result<NewFileSaved, String>) -> Vec<Do> {
        let step = std::mem::replace(&mut self.step, Step::Rest);
        let Step::Naming {
            revision,
            text,
            again,
        } = step
        else {
            self.step = step;
            return Vec::new();
        };
        let said = match answer {
            Ok(NewFileSaved::Saved { name, saves }) => {
                self.fresh = false;
                self.name = name;
                let rev = saves.rev.clone();
                self.saves = Some(saves);
                self.now_at(rev, text);
                self.saved_revision = revision;
                self.marked(revision)
            }
            Ok(NewFileSaved::Cancelled) => vec![self.is_new()],
            Err(why) => vec![unsaved(why, &[(AGAIN, "Try again")])],
        };
        let more = if again { self.changed() } else { Vec::new() };
        [said, more].concat()
    }

    /// The host could not keep a note that is nowhere else: the person is told while it is open.
    pub fn not_kept(&mut self) -> Vec<Do> {
        if !self.fresh || matches!(self.step, Step::Naming { .. }) {
            return Vec::new();
        }
        let why = "This note could not be kept on this device. Save it to a file.";
        vec![unsaved(why.into(), &[(AGAIN, "Save…")])]
    }
}

/// Its first line with anything in it, without the marks of a heading or a list.
fn suggested(text: &str) -> String {
    let marks = |c: char| c.is_whitespace() || matches!(c, '#' | '-' | '*' | '>' | '.');
    let mut lines = text.lines().map(|l| l.trim_matches(marks));
    let first = lines.find(|l| !l.is_empty()).unwrap_or(UNTITLED);
    let cut: String = first.chars().take(NAME_CHARS).collect();
    cut.replace(char::is_control, " ").trim_end().into()
}

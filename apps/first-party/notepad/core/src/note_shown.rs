//! The field shows a note: what it was opened on, what was left unsaved of it, what it became.

use crate::act::Do;
use crate::note::{Note, Step};
use crate::text_file::TextFile;
use citadel_app_sdk_types::calls::{TextShown, TextState};

impl Note {
    /// What became of a `Do::Show`: None when the field refused it, because somebody types in it.
    pub fn shown(&mut self, shown: Option<TextShown>) -> Vec<Do> {
        match std::mem::replace(&mut self.step, Step::Rest) {
            Step::Opening { again } => {
                let mut next = shown.map_or_else(Vec::new, |s| self.opened(s));
                if again {
                    next.extend(self.changed());
                }
                next
            }
            Step::Following { rev, theirs, again } => {
                let took = shown.is_some();
                if let Some(shown) = shown {
                    self.form = theirs.form;
                    self.typed = theirs.text.clone();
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
        let left = self.left.take();
        if self.fresh {
            return self.fresh_shown(shown.draft);
        }
        // What the field kept is of the last moment, what was handed over of the last rest.
        let (Some(draft), Some(_)) = (shown.draft.or(left), &self.saves) else {
            return Vec::new();
        };
        if draft.text == self.saved {
            return vec![Do::Mark(self.is_saved(shown.revision))];
        }
        self.typed = draft.text.clone();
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
}

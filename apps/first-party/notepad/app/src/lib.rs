//! Notepad (`net.avarok.notepad`): one plain text file, in a window or as a card on the desktop.
//! The page draws the field (`ui.text`) and saves the file it opened (`files.opened`); everything
//! decided about it is in `notepad-core`, and this crate performs it.

use citadel_app_sdk::text::{self, TextEvent, TextShow};
use citadel_app_sdk::types::calls::OpenedFileSaves;
use citadel_app_sdk::{export_app, files, log, menus, suspension};
use citadel_app_sdk::{App, AppContext, AppEvent, CloseContext, CloseReason, InitFailure};
use citadel_app_sdk::{Kept, Refused, StopError, SuspendReason, Suspension};
use notepad_core::act::Do;
use notepad_core::note::Note;
use notepad_core::note_fresh::{EXTENSION, UNTITLED};
use notepad_core::note_stop::Left;

struct Notepad {
    note: Option<Note>,
    /// The host has menus for its window, and keeps what it leaves there.
    windowed: bool,
    /// What an earlier window left, until this one shows it.
    left: Option<Left>,
}

/// Why the page did not save, for a person.
fn words(why: &Refused) -> String {
    match why {
        Refused::Ungranted => "Notepad may not save the files opened in it here.".into(),
        Refused::Policy(said) => said.clone(),
        _ => "Your files could not be reached.".into(),
    }
}

/// Shown when Notepad was opened by itself, with no file.
fn no_file() -> TextShow {
    TextShow {
        label: "No file is open".into(),
        text: String::new(),
        placeholder: "Open a text file here, or make one: Create File, in the desktop's menu."
            .into(),
        read_only: Some("No file is open.".into()),
        max_bytes: notepad_core::MAX_FILE_BYTES,
        keep: None,
        only_at: None,
    }
}

impl Notepad {
    fn open(&mut self, name: &str, bytes: &[u8], saves: Option<OpenedFileSaves>) {
        let (note, first) = Note::open(name, bytes, saves);
        let note = match self.left.take() {
            Some(left) => note.with_left(left),
            None => note,
        };
        self.show(note, first);
    }

    /// Opened on no file. Whatever was left is shown, also of a file that is not there any more.
    fn open_none(&mut self) {
        if !self.windowed {
            return drop(text::show(no_file()));
        }
        let (note, first) = Note::fresh(self.left.take().map_or_else(String::new, |l| l.text));
        self.show(note, first);
    }

    fn show(&mut self, note: Note, first: Vec<Do>) {
        self.note = Some(note);
        self.say_menus();
        self.perform(first);
    }

    fn say_menus(&self) {
        if let Some(note) = self.note.as_ref().filter(|_| self.windowed) {
            let (title, rows) = notepad_core::menus::of(note);
            let again = title.is_some().then(|| rows.clone());
            menus::set(title, rows).then(|_: &mut Notepad, r| {
                // The host draws no title with a character that cannot be seen; the menus are its all the same.
                if let (Err(_), Some(rows)) = (r, again) {
                    drop(menus::set(Some(UNTITLED.into()), rows));
                }
            });
        }
    }

    fn with(&mut self, step: impl FnOnce(&mut Note) -> Vec<Do>) {
        let called = self.note.as_ref().and_then(notepad_core::menus::title);
        let next = self.note.as_mut().map(step).unwrap_or_default();
        if called != self.note.as_ref().and_then(notepad_core::menus::title) {
            self.say_menus();
        }
        self.perform(next);
    }

    fn perform(&mut self, actions: Vec<Do>) {
        for action in actions {
            match action {
                Do::Show(field) => text::show(field).then(|app: &mut Notepad, r| {
                    app.with(|n| n.shown(r.ok()));
                }),
                Do::Read => text::read().then(|app: &mut Notepad, r| {
                    app.with(|n| n.read(r.ok()));
                }),
                Do::Mark(state) => drop(text::mark(state)),
                Do::Keep(kept) => suspension::keep(kept).then(|app: &mut Notepad, r| {
                    if let Err(why) = &r {
                        let _ = log::warn(&format!("not kept: {why:?}"));
                        app.with(Note::not_kept);
                    }
                }),
                Do::SaveNew { name, bytes } => {
                    files::save_new(&name, EXTENSION, bytes).then(|app: &mut Notepad, r| {
                        app.with(|n| n.named(r.map_err(|why| words(&why))));
                    });
                }
                Do::Save { file, base, bytes } => {
                    files::save_opened(file, &base, bytes).then(|app: &mut Notepad, r| {
                        if let Err(why) = &r {
                            let _ = log::warn(&format!("not saved: {why:?}"));
                        }
                        app.with(|n| n.answered(r.map_err(|why| words(&why))));
                    });
                }
            }
        }
    }
}

impl App for Notepad {
    fn init(ctx: AppContext) -> Result<Self, InitFailure> {
        if !ctx.has_text() {
            return Err(InitFailure::DECLINED);
        }
        Ok(Notepad {
            note: None,
            windowed: ctx.has_suspension(),
            left: None,
        })
    }

    fn start_from(ctx: AppContext, suspension: Suspension) -> Result<Self, InitFailure> {
        let left = Left::read(&suspension.kept).ok_or(InitFailure::CANNOT_READ)?;
        let mut app = Self::init(ctx)?;
        app.left = Some(left);
        Ok(app)
    }

    fn event(&mut self, event: AppEvent) {
        match event {
            // A file it was opened with is on its way already, before the answer to anything asked
            // now: only without one is there nothing to show.
            AppEvent::Init => text::hide().then(|app: &mut Notepad, _| {
                if app.note.is_none() {
                    app.open_none();
                }
            }),
            AppEvent::OpenFile {
                name, bytes, saves, ..
            } => self.open(&name, &bytes.0, saves),
            AppEvent::OpenedFileChanged { rev, bytes, .. } => {
                self.with(|n| n.changed_elsewhere(rev, &bytes.0));
            }
            AppEvent::Text(TextEvent::Changed { .. }) => self.with(Note::changed),
            AppEvent::Text(TextEvent::Action { id }) => self.with(|n| n.pressed(&id)),
            AppEvent::MenuChosen { row, .. } if row == notepad_core::menus::SAVE => {
                self.with(Note::save);
            }
            _ => {}
        }
    }

    fn can_cleanly_stop(&self) -> Result<bool, StopError> {
        Ok(self.left.is_none() && self.note.as_ref().is_none_or(Note::can_stop))
    }

    fn get_suspension_tooltip(&self) -> String {
        self.note.as_ref().map_or_else(String::new, Note::not_saved)
    }

    fn suspension_state(&mut self) -> Result<Kept, StopError> {
        let note = self.note.as_ref();
        note.map(Note::kept)
            .ok_or_else(|| StopError("the note is not open yet".into()))
    }

    fn suspend(&mut self, _reason: SuspendReason) {}

    fn resume(&mut self) {}

    fn close(&mut self, _ctx: &CloseContext, reason: CloseReason) {
        // What is suspended was handed over already.
        if !matches!(reason, CloseReason::Suspended) {
            self.with(Note::closing);
        }
    }
}

export_app!(Notepad);

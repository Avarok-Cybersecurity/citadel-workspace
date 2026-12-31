//! Notepad (`net.avarok.notepad`): one plain text file, in a window or as a card on the desktop.
//! The page draws the field (`ui.text`) and saves the file it opened (`files.opened`); everything
//! decided about it is in `notepad-core`, and this crate performs it.

use citadel_app_sdk::text::{self, TextEvent, TextShow};
use citadel_app_sdk::types::calls::OpenedFileSaves;
use citadel_app_sdk::{export_app, files, log};
use citadel_app_sdk::{App, AppContext, AppEvent, CloseContext, CloseReason, InitFailure};
use citadel_app_sdk::{Refused, SuspendReason};
use notepad_core::act::Do;
use notepad_core::note::Note;

struct Notepad {
    note: Option<Note>,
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
        self.note = Some(note);
        self.perform(first);
    }

    fn with(&mut self, step: impl FnOnce(&mut Note) -> Vec<Do>) {
        let next = self.note.as_mut().map(step).unwrap_or_default();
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
        Ok(Notepad { note: None })
    }

    fn event(&mut self, event: AppEvent) {
        match event {
            // A file it was opened with is on its way already, before the answer to anything asked
            // now: only without one is there nothing to show.
            AppEvent::Init => text::hide().then(|app: &mut Notepad, _| {
                if app.note.is_none() {
                    drop(text::show(no_file()));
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
            _ => {}
        }
    }

    fn suspend(&mut self, _reason: SuspendReason) {}

    fn resume(&mut self) {}

    fn close(&mut self, _ctx: &CloseContext, _reason: CloseReason) {
        self.with(Note::closing);
    }
}

export_app!(Notepad);

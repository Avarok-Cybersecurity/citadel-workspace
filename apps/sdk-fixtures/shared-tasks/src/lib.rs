//! A task list a workspace shares, in two parts:
//!
//! - `tasks/<id>.json` in a **shared folder** is what everyone has. Adding a task is writing a
//!   file; someone else's arrives as an event.
//! - A **LatticeDB** in the private folder is this member's index of it: which task blocks which,
//!   which are alike, which mention a word. It is made from the files, so nobody has to share it.
//!
//! Commands come as UI actions, answers go to the log, so that a test can hold the conversation.

use citadel_app_sdk::fs::{self, Event, Filesystem, Limits, Shared};
use citadel_app_sdk::{
    events, export_app, log, task, App, AppContext, AppEvent, CloseContext, CloseReason,
    InitFailure, SuspendReason,
};
#[cfg(feature = "lattice")]
mod index;
#[cfg(not(feature = "lattice"))]
#[path = "no_index.rs"]
mod index;

use index::{Index, Task};
use std::cell::RefCell;
use std::rc::Rc;

/// The manifest's `limits.topics` for the topic `tasks`.
const LIMITS: Limits = Limits::for_topic(16_384, 4);

pub(crate) type Failure = Box<dyn std::error::Error>;

struct Tasks {
    ctx: AppContext,
    folder: Option<Shared>,
    /// Taken by one command at a time.
    index: Rc<RefCell<Option<Index>>>,
}

pub(crate) fn say(what: &str, answer: impl std::fmt::Display) {
    let _ = log::info(&format!("{what}={answer}"));
}

fn done(what: &str, result: Result<String, Failure>) {
    match result {
        Ok(answer) => say(what, answer),
        Err(e) => say(what, format!("failed: {e}")),
    }
}

impl App for Tasks {
    fn init(ctx: AppContext) -> Result<Self, InitFailure> {
        // A shared folder sends as time passes.
        events::request_frames(true).then(|_: &mut Tasks, _| {});
        let context = ctx.clone();
        task::spawn_then(
            async move {
                let folder = fs::shared(&context, "tasks", LIMITS, Tasks::changed).await?;
                folder.create_dir_all("tasks").await?;
                let index = Index::open().await?;
                Ok((folder, index))
            },
            |app: &mut Tasks, opened: Result<(Shared, Index), Failure>| match opened {
                Ok((folder, index)) => {
                    app.folder = Some(folder);
                    app.index.replace(Some(index));
                    say("open", "ok");
                }
                Err(e) => say("open", format!("failed: {e}")),
            },
        );
        Ok(Tasks {
            ctx,
            folder: None,
            index: Rc::default(),
        })
    }

    fn event(&mut self, event: AppEvent) {
        if let AppEvent::UiAction { id } = event {
            self.command(&id);
        }
    }

    fn suspend(&mut self, _reason: SuspendReason) {}
    fn resume(&mut self) {}
    fn close(&mut self, _ctx: &CloseContext, _reason: CloseReason) {}
}

impl Tasks {
    /// Someone else changed the folder: bring the index up to it.
    fn changed(&mut self, event: Event) {
        match event {
            Event::Changed { path, by } => {
                say("heard", format!("{path} from {by}"));
                self.reindex(path);
            }
            Event::Removed { path } => say("gone", path),
            Event::NoRoom { path } => say("no room", path),
        }
    }

    fn reindex(&self, path: String) {
        let (Some(folder), index) = (self.folder.clone(), self.index.clone()) else {
            return;
        };
        task::spawn(async move {
            done("indexed", keep(&folder, &index, &path).await);
        });
    }

    /// `add <id> <json>`, `read <id>`, `ls`, `private <text>`, `escape <path>`, or a question
    /// for the index.
    fn command(&mut self, line: &str) {
        let (word, rest) = line.split_once(' ').unwrap_or((line, ""));
        let (word, rest) = (word.to_string(), rest.to_string());
        let Some(folder) = self.folder.clone() else {
            return say(&word, "not open yet");
        };
        let index = self.index.clone();
        let me = self.ctx.acting_username.clone();
        task::spawn(async move {
            let answer = answer(&word, &rest, &me, &folder, &index).await;
            done(&word, answer);
        });
    }
}

async fn answer(
    word: &str,
    rest: &str,
    me: &str,
    folder: &Shared,
    index: &RefCell<Option<Index>>,
) -> Result<String, Failure> {
    match word {
        "add" => {
            let (id, json) = rest.split_once(' ').ok_or("add <id> <json>")?;
            let path = format!("tasks/{id}.json");
            folder.write(&path, json).await?;
            keep(folder, index, &path).await
        }
        "read" => Ok(folder.read_to_string(format!("tasks/{rest}.json")).await?),
        "ls" => {
            let entries = folder.read_dir("tasks").await?;
            let names = entries.map(|e| Ok(e?.file_name().to_string_lossy().into_owned()));
            Ok(names.collect::<std::io::Result<Vec<_>>>()?.join(","))
        }
        "private" => {
            fs::create_dir_all("notes").await?;
            fs::write("notes/mine.txt", format!("{me}: {rest}")).await?;
            Ok(fs::read_to_string("notes/mine.txt").await?)
        }
        "escape" => Ok(fs::read_to_string(rest).await?),
        question => {
            let index = index.borrow();
            let index = index.as_ref().ok_or("the index is busy")?;
            index.ask(question, rest)
        }
    }
}

/// Reads the task at `path` into the index.
async fn keep(
    folder: &Shared,
    index: &RefCell<Option<Index>>,
    path: &str,
) -> Result<String, Failure> {
    let Some(id) = path
        .strip_prefix("tasks/")
        .and_then(|p| p.strip_suffix(".json"))
    else {
        return Ok(format!("{path} is no task"));
    };
    let task: Task = serde_json::from_slice(&folder.read(path).await?)?;
    // Held over the write: the next one waits for the app's next turn.
    let mut mine = loop {
        match index.take() {
            Some(mine) => break mine,
            None => task::next_turn().await,
        }
    };
    let kept = mine.keep(id, &task).await;
    index.replace(Some(mine));
    kept.map(|()| id.to_string())
}

export_app!(Tasks);

//! The check the transports hold. One reader asks the operating system, on a thread of its own;
//! every connection waiting when a read starts is answered by that read, so many arrivals at once
//! cost one read and the person's own page is never behind them.

use super::refusal_log::RefusalLog;
use super::{decide, Connection, Lookup, LookupError, Refusal};
use citadel_io::tokio;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{mpsc, oneshot};

/// The operating system's side.
pub trait ConnectionOwners: Send + 'static {
    /// The owners of the sockets at each connection's far end, in the order asked. One read
    /// serves them all where the system lists sockets rather than answering about one.
    fn owners(&mut self, asked: &[Connection]) -> Vec<Lookup>;
}

/// Who is asked about.
pub trait Caller: Send + Sync {
    fn connection(&self) -> Connection;
    /// Whether its own end is closed, where the transport can tell.
    fn has_gone(&self) -> bool {
        false
    }
}

impl Caller for Connection {
    fn connection(&self) -> Connection {
        *self
    }
}

/// Connections answered by one read, and the most that wait for the next. Further ones wait to
/// join the queue, within the bound their handshake already has.
const MOST_AT_ONCE: usize = 256;
/// A list read while it changes can miss a socket that is there.
const LOOKS: usize = 3;
const BETWEEN_LOOKS: Duration = Duration::from_millis(10);

struct Question {
    connection: Connection,
    answer: oneshot::Sender<Lookup>,
}

#[derive(Clone)]
pub struct OwnerCheck {
    mode: Mode,
    log: Arc<RefusalLog>,
}

#[derive(Clone)]
enum Mode {
    SameUser {
        reader: mpsc::Sender<Question>,
        mine: u32,
    },
    /// Every local connection, whoever's it is.
    AnyUser,
}

impl OwnerCheck {
    /// Only programs of the user running this process, as this system tells it.
    #[cfg(target_os = "linux")]
    pub fn same_user() -> std::io::Result<Self> {
        Self::asking(super::linux::SocketQuery, effective_user())
    }

    /// Only programs of the user running this process, as this system tells it.
    #[cfg(target_os = "macos")]
    pub fn same_user() -> std::io::Result<Self> {
        let mine = effective_user();
        Self::asking(super::macos::OwnProcesses::of(mine), mine)
    }

    /// `same-user-strict`. Only macOS has callers it cannot be certain of.
    #[cfg(target_os = "macos")]
    pub fn same_user_strict() -> std::io::Result<Self> {
        let mine = effective_user();
        Self::asking(super::macos::OwnProcesses::of(mine).strict(), mine)
    }
    #[cfg(not(target_os = "macos"))]
    pub fn same_user_strict() -> std::io::Result<Self> {
        Self::same_user()
    }

    /// `same_user`, counting this process: these tests' clients run in it. On macOS only is it
    /// skipped otherwise.
    #[cfg(all(test, any(target_os = "linux", target_os = "macos")))]
    pub(crate) fn same_user_in_tests() -> std::io::Result<Self> {
        Self::of_user_in_tests(effective_user())
    }

    /// The real lookup, as an agent run by `mine` would hold it.
    #[cfg(all(test, target_os = "macos"))]
    pub(crate) fn of_user_in_tests(mine: u32) -> std::io::Result<Self> {
        Self::asking(super::macos::OwnProcesses::including_this_one(mine), mine)
    }
    #[cfg(all(test, target_os = "linux"))]
    pub(crate) fn of_user_in_tests(mine: u32) -> std::io::Result<Self> {
        Self::asking(super::linux::SocketQuery, mine)
    }

    /// No lookup is written for this system yet, so nothing is checked: said once, in the log.
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    pub fn same_user() -> std::io::Result<Self> {
        log::warn!(target: super::OWNER_LOG_TARGET, "This system's local connections are not checked for their user.");
        Ok(Self::any_user())
    }

    /// Every user of this computer: `--connection-owner any-user`, for a proxy in a container.
    pub fn any_user() -> Self {
        Self {
            mode: Mode::AnyUser,
            log: Arc::default(),
        }
    }

    /// Ask `owners`, admitting `mine`.
    pub fn asking(owners: impl ConnectionOwners, mine: u32) -> std::io::Result<Self> {
        let (reader, questions) = mpsc::channel(MOST_AT_ONCE);
        std::thread::Builder::new()
            .name("connection-owner".into())
            .spawn(move || answer_all(owners, questions))?;
        Ok(Self {
            mode: Mode::SameUser { reader, mine },
            log: Arc::default(),
        })
    }

    /// Whether connections are checked at all: not under `any-user`, nor on a system without a
    /// lookup (Windows).
    pub fn asks_the_system(&self) -> bool {
        matches!(self.mode, Mode::SameUser { .. })
    }

    /// Whether `caller` may go on; a refusal is written down here. Whether it has gone is asked of
    /// one that was not found, and only names the refusal: it admits nobody.
    pub async fn admit(&self, caller: impl Caller) -> Result<(), Refusal> {
        let connection = caller.connection();
        let Mode::SameUser { reader, mine } = &self.mode else {
            return Ok(());
        };
        let mut verdict = decide(&ask(reader, connection).await, *mine);
        for _ in 1..LOOKS {
            if verdict != Err(Refusal::NotFound) {
                break;
            }
            tokio::time::sleep(BETWEEN_LOOKS).await;
            verdict = decide(&ask(reader, connection).await, *mine);
        }
        if verdict == Err(Refusal::NotFound) && caller.has_gone() {
            verdict = Err(Refusal::Gone);
        }
        if let Err(refusal) = &verdict {
            self.log.write(&connection, refusal);
        }
        verdict
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(super) fn effective_user() -> u32 {
    // SAFETY: geteuid takes no arguments and cannot fail.
    unsafe { libc::geteuid() }
}

async fn ask(reader: &mpsc::Sender<Question>, connection: Connection) -> Lookup {
    let stopped = || LookupError::Failed("the lookup has stopped".into());
    let (answer, answered) = oneshot::channel();
    reader
        .send(Question { connection, answer })
        .await
        .map_err(|_| stopped())?;
    answered.await.map_err(|_| stopped())?
}

fn answer_all(mut owners: impl ConnectionOwners, mut questions: mpsc::Receiver<Question>) {
    while let Some(first) = questions.blocking_recv() {
        let mut waiting = vec![first];
        while waiting.len() < MOST_AT_ONCE {
            match questions.try_recv() {
                Ok(next) => waiting.push(next),
                Err(_) => break,
            }
        }
        // A caller that gave up is not worth a read.
        waiting.retain(|q| !q.answer.is_closed());
        if waiting.is_empty() {
            continue;
        }
        let asked: Vec<Connection> = waiting.iter().map(|q| q.connection).collect();
        let start = Instant::now();
        let answers = owners.owners(&asked);
        let took = start.elapsed();
        for (question, lookup) in waiting.into_iter().zip(answers) {
            let _ = question.answer.send(lookup);
        }
        // As long again at rest, so no flood gets more than half this thread's time.
        std::thread::sleep(took);
    }
}

#[cfg(all(test, not(any(target_os = "linux", target_os = "macos"))))]
impl OwnerCheck {
    /// There is no lookup to run here, so it is what the agent itself holds.
    pub(crate) fn same_user_in_tests() -> std::io::Result<Self> {
        Self::same_user()
    }
}

#[cfg(test)]
#[path = "check_tests.rs"]
mod tests;

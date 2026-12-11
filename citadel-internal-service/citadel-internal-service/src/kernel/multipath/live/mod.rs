//! The live device mailbox: one messenger per signed-in session, answering `MailboxSend`,
//! `MailboxTake`, `MailboxCommit` and `GetMailboxState`.
//!
//! A messenger is not Send (its server path and stores hold single-threaded state), so each runs
//! as a local task: natively on one dedicated thread with its own current-thread runtime, in the
//! browser on the page's own executor. It opens on the session's first mailbox request and lasts
//! as long as that session's sign-in (`Connection::instance`); a session signed in again gets a
//! new one, which resumes the durable outbox.

mod absorb;
mod accounts;
mod policy;
mod serve;
mod session;
mod split;
mod wire;

use crate::kernel::reconnect::instance::Instance;
use crate::kernel::CitadelWorkspaceService;
use citadel_internal_service_connector::io_interface::IOInterface;
use citadel_internal_service_types::{
    InternalServiceRequest, InternalServiceResponse, MailboxRefusal,
};
use citadel_multipath::messenger::Limits;
use citadel_sdk::prelude::Ratchet;
use futures::channel::{mpsc, oneshot};
use parking_lot::Mutex;
use serve::{refuse_all, Command, Op};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use uuid::Uuid;

pub use policy::AGENT_MESSENGER;

/// Every value the agent's messengers run with, from the binary. No defaults (PCND).
#[derive(Clone, Copy, Debug)]
pub struct MessengerConfig {
    pub limits: Limits,
    /// How often a messenger retries, expires and sends the acks it owes.
    pub tick: Duration,
}

type Sessions = HashMap<u64, (Instance, mpsc::UnboundedSender<Command>)>;

pub(crate) struct Messengers {
    config: MessengerConfig,
    sessions: Mutex<Sessions>,
    #[cfg(not(target_family = "wasm"))]
    host: host::Host,
}

impl Messengers {
    pub(crate) fn new(config: MessengerConfig) -> Result<Self, String> {
        Ok(Self {
            config,
            sessions: Mutex::new(HashMap::new()),
            #[cfg(not(target_family = "wasm"))]
            host: host::Host::start()?,
        })
    }
}

/// The request's session, operation and id; `None` for any other request.
fn op_of(request: InternalServiceRequest) -> Option<(u64, Uuid, Op)> {
    Some(match request {
        InternalServiceRequest::MailboxSend {
            request_id,
            cid,
            to,
            body,
            ttl_ms,
        } => (cid, request_id, Op::Send { to, body, ttl_ms }),
        InternalServiceRequest::MailboxTake { request_id, cid } => (cid, request_id, Op::Take),
        InternalServiceRequest::MailboxCommit {
            request_id,
            cid,
            through,
        } => (cid, request_id, Op::Commit { through }),
        InternalServiceRequest::GetMailboxState { request_id, cid } => (cid, request_id, Op::State),
        _ => return None,
    })
}

/// A mailbox request's session and id; `None` for any other request.
fn ids_of(request: &InternalServiceRequest) -> Option<(u64, Uuid)> {
    match request {
        InternalServiceRequest::MailboxSend {
            request_id, cid, ..
        }
        | InternalServiceRequest::MailboxTake { request_id, cid }
        | InternalServiceRequest::MailboxCommit {
            request_id, cid, ..
        }
        | InternalServiceRequest::GetMailboxState { request_id, cid } => Some((*cid, *request_id)),
        _ => None,
    }
}

/// What the ownership gate answers a mailbox request it refused (requests/mod.rs).
pub(crate) fn refusal(
    request: &InternalServiceRequest,
    message: &str,
) -> Option<InternalServiceResponse> {
    let (cid, request_id) = ids_of(request)?;
    Some(wire::failure(
        cid,
        request_id,
        MailboxRefusal::NotReady,
        message.to_string(),
    ))
}

impl<T: IOInterface + Sync, R: Ratchet> CitadelWorkspaceService<T, R> {
    /// Answers a mailbox request through its session's messenger, opening one if needed.
    pub(crate) async fn mailbox_answer(
        &self,
        request: InternalServiceRequest,
    ) -> Option<InternalServiceResponse> {
        let (cid, request_id, op) = op_of(request)?;
        let refuse = |refusal, message: String| wire::failure(cid, request_id, refusal, message);
        let Some(messengers) = self.messengers.clone() else {
            let message = "this agent runs no messenger".to_string();
            return Some(refuse(MailboxRefusal::NotConfigured, message));
        };
        let Some(instance) = self
            .server_connection_map
            .read()
            .get(&cid)
            .map(|c| c.instance)
        else {
            return Some(refuse(
                MailboxRefusal::NotReady,
                format!("{cid} is not signed in"),
            ));
        };
        let commands = self.messenger_for(&messengers, cid, instance);
        let (reply, answer) = oneshot::channel();
        let command = Command::Request {
            request_id,
            op,
            reply,
        };
        if commands.unbounded_send(command).is_err() {
            let _gone = messengers.sessions.lock().remove(&cid);
            let message = "the session's messenger stopped; ask again".to_string();
            return Some(refuse(MailboxRefusal::NotReady, message));
        }
        Some(answer.await.unwrap_or_else(|_| {
            let _gone = messengers.sessions.lock().remove(&cid);
            refuse(
                MailboxRefusal::NotReady,
                "the session's messenger could not open".into(),
            )
        }))
    }

    fn messenger_for(
        &self,
        messengers: &Arc<Messengers>,
        cid: u64,
        instance: Instance,
    ) -> mpsc::UnboundedSender<Command> {
        let mut sessions = messengers.sessions.lock();
        if let Some((running, commands)) = sessions.get(&cid) {
            if *running == instance && !commands.is_closed() {
                return commands.clone();
            }
        }
        let (commands, received) = mpsc::unbounded();
        let _replaced = sessions.insert(cid, (instance, commands.clone()));
        let (this, config) = (self.clone(), messengers.config);
        let run = move || -> futures::future::LocalBoxFuture<'static, ()> {
            Box::pin(async move {
                match session::open(&this, cid, config.limits).await {
                    Ok(messenger) => serve::serve(cid, messenger, received, config.tick).await,
                    Err(message) => {
                        citadel_sdk::logging::warn!(target: "citadel", "[Mailbox] {cid}: no messenger: {message}");
                        refuse_all(cid, received, message).await;
                    }
                }
            })
        };
        #[cfg(not(target_family = "wasm"))]
        messengers.host.run(Box::new(run));
        #[cfg(target_family = "wasm")]
        crate::rt::spawn(run());
        commands
    }
}

#[cfg(not(target_family = "wasm"))]
mod host {
    //! The native messengers' thread: a current-thread runtime with a local set, running each
    //! messenger it is handed until the thread's channel closes.

    use futures::future::LocalBoxFuture;
    use tokio::sync::mpsc;

    pub(super) type Job = Box<dyn FnOnce() -> LocalBoxFuture<'static, ()> + Send>;

    pub(super) struct Host(mpsc::UnboundedSender<Job>);

    impl Host {
        pub(super) fn start() -> Result<Self, String> {
            let (jobs, mut received) = mpsc::unbounded_channel::<Job>();
            let runtime = tokio::runtime::Builder::new_current_thread()
                .enable_all()
                .build()
                .map_err(|err| format!("the messengers' runtime: {err}"))?;
            std::thread::Builder::new()
                .name("citadel-messengers".into())
                .spawn(move || {
                    let local = tokio::task::LocalSet::new();
                    local.block_on(&runtime, async move {
                        while let Some(job) = received.recv().await {
                            let _task = tokio::task::spawn_local(job());
                        }
                    });
                })
                .map_err(|err| format!("the messengers' thread: {err}"))?;
            Ok(Self(jobs))
        }

        pub(super) fn run(&self, job: Job) {
            if self.0.send(job).is_err() {
                citadel_sdk::logging::error!(target: "citadel", "[Mailbox] the messengers' thread has ended");
            }
        }
    }
}

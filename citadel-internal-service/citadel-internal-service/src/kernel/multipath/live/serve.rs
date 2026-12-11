//! One session's messenger task: it alone touches the messenger, answering the requests that
//! reach it in order, taking what the server forwards while it waits, and ticking (retries,
//! expiry, owed acks) on the binary's interval. Nothing here is Send: it runs where it started.

use super::absorb::{absorb, commit_kept};
use super::session::SessionMessenger;
use super::split::{Reader, Split};
use super::wire::{committed, failure, kept_through, sent, state, taken};
use citadel_internal_service_types::{InternalServiceResponse, MailboxPosition, MailboxRefusal};
use citadel_multipath::inbox::Received;
use citadel_multipath::messenger::{SendError, SendOpts};
use citadel_multipath::{Cid, DeviceId, FrameLink, PathId, Seq, Ttl};
use citadel_sdk::prelude::Ratchet;
use futures::channel::{mpsc, oneshot};
use futures::StreamExt;
use std::time::Duration;
use uuid::Uuid;

pub(crate) enum Command {
    /// A mailbox request from a window.
    Request {
        request_id: Uuid,
        op: Op,
        reply: oneshot::Sender<InternalServiceResponse>,
    },
    /// The admitted devices of account `of`, for ILM's roster (kernel/ilm/roster_io.rs).
    Devices {
        of: u64,
        reply: oneshot::Sender<Result<Vec<[u8; 16]>, String>>,
    },
    /// ILM's frames from the account's other devices (split.rs).
    IlmTake {
        reply: oneshot::Sender<Result<Vec<Received>, String>>,
    },
    /// ILM kept its frames through each seq given.
    IlmCommit {
        through: Vec<(DeviceId, Seq)>,
        reply: oneshot::Sender<Result<(), String>>,
    },
}

pub(crate) enum Op {
    Send {
        to: Vec<u64>,
        body: Vec<u8>,
        ttl_ms: Option<u64>,
    },
    Take,
    Commit {
        through: Vec<MailboxPosition>,
    },
    State,
}

enum Event<F> {
    Command(Option<Command>),
    Frame(F),
    Tick,
}

pub(crate) async fn serve<R: Ratchet>(
    cid: u64,
    mut messenger: SessionMessenger<R>,
    mut commands: mpsc::UnboundedReceiver<Command>,
    tick: Duration,
) {
    // What arrived and is not yet handed up or committed, by reader.
    let mut arrived = Split::default();
    // What waited while this device was away, a wake above all: it is why the device is back.
    match messenger.fetch_mailbox().await {
        Ok(waiting) => absorb(cid, &mut messenger, &mut arrived, waiting).await,
        Err(err) => {
            citadel_sdk::logging::info!(target: "citadel", "[Mailbox] {cid}: the mailbox was not read at open: {err:?}")
        }
    }
    let mut ticks = crate::rt::time::interval(tick);
    loop {
        let event = tokio::select! {
            command = commands.next() => Event::Command(command),
            frame = messenger.server_mut().recv() => Event::Frame(frame),
            _ = ticks.tick() => Event::Tick,
        };
        match event {
            Event::Command(None) => return,
            Event::Command(Some(Command::Request {
                request_id,
                op,
                reply,
            })) => {
                let response = answer(cid, &mut messenger, &mut arrived, request_id, op).await;
                let _gone = reply.send(response);
            }
            Event::Command(Some(Command::Devices { of, reply })) => {
                let devices = match messenger.admitted_devices(Cid(of)).await {
                    Ok(devices) => Ok(devices.into_iter().map(|d| d.device).collect()),
                    // Only this device is listed: the account has no other.
                    Err(SendError::NoDevices(_)) => Ok(Vec::new()),
                    Err(err) => Err(format!("{err:?}")),
                };
                let _gone = reply.send(devices);
            }
            Event::Command(Some(Command::IlmTake { reply })) => {
                let taken = match messenger.fetch_mailbox().await {
                    Ok(more) => {
                        absorb(cid, &mut messenger, &mut arrived, more).await;
                        Ok(arrived.take_ilm())
                    }
                    Err(err) => Err(format!("{err:?}")),
                };
                let _gone = reply.send(taken);
            }
            Event::Command(Some(Command::IlmCommit { through, reply })) => {
                let commit = arrived.kept(Reader::Ilm, &through);
                let _gone = reply.send(commit_kept(&mut messenger, &commit).await);
            }
            Event::Frame(Ok(frame)) => match messenger.on_frame(PathId::Server, frame).await {
                Ok(inbound) => absorb(cid, &mut messenger, &mut arrived, inbound).await,
                Err(err) => {
                    citadel_sdk::logging::warn!(target: "citadel", "[Mailbox] {cid}: a forwarded frame was refused: {err:?}")
                }
            },
            Event::Frame(Err(err)) => {
                // Its route was replaced or its session ended. The outbox is durable: the next
                // messenger for this account resumes it and sends everything again.
                citadel_sdk::logging::info!(target: "citadel", "[Mailbox] {cid}: the server path ended ({err:?}); the messenger stops");
                return;
            }
            Event::Tick => {
                for event in messenger.tick().await {
                    citadel_sdk::logging::debug!(target: "citadel", "[Mailbox] {cid}: {event:?}");
                }
            }
        }
    }
}

async fn answer<R: Ratchet>(
    cid: u64,
    messenger: &mut SessionMessenger<R>,
    arrived: &mut Split,
    request_id: Uuid,
    op: Op,
) -> InternalServiceResponse {
    match op {
        Op::Send { to, body, ttl_ms } => {
            let members: Vec<Cid> = to.into_iter().map(Cid).collect();
            let opts = SendOpts {
                ttl: ttl_ms.map(Ttl),
            };
            sent(
                cid,
                request_id,
                messenger.send_group(&members, &body, opts).await,
            )
        }
        Op::Take => match messenger.fetch_mailbox().await {
            Ok(more) => {
                absorb(cid, messenger, arrived, more).await;
                taken(cid, request_id, arrived.take_windows())
            }
            Err(err) => failure(cid, request_id, MailboxRefusal::Io, format!("{err:?}")),
        },
        Op::Commit { through } => match kept_through(&through) {
            Err(message) => failure(cid, request_id, MailboxRefusal::NotReady, message),
            Ok(kept) => {
                let through: Vec<(DeviceId, Seq)> = kept.iter().map(|r| (r.from, r.seq)).collect();
                let commit = arrived.kept(Reader::Windows, &through);
                match commit_kept(messenger, &commit).await {
                    Ok(()) => committed(cid, request_id),
                    Err(err) => failure(cid, request_id, MailboxRefusal::Io, err),
                }
            }
        },
        Op::State => state(cid, request_id, messenger.device(), messenger.pending()),
    }
}

/// A session whose messenger could not open answers what it was asked with why.
pub(crate) async fn refuse_all(
    cid: u64,
    mut received: mpsc::UnboundedReceiver<Command>,
    message: String,
) {
    received.close();
    while let Ok(command) = received.try_recv() {
        match command {
            Command::Request {
                request_id, reply, ..
            } => {
                let refused = failure(cid, request_id, MailboxRefusal::NotReady, message.clone());
                let _gone = reply.send(refused);
            }
            Command::Devices { reply, .. } => {
                let _gone = reply.send(Err(message.clone()));
            }
            Command::IlmTake { reply } => {
                let _gone = reply.send(Err(message.clone()));
            }
            Command::IlmCommit { reply, .. } => {
                let _gone = reply.send(Err(message.clone()));
            }
        }
    }
}

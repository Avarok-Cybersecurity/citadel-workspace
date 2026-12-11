//! The C2S channel as a `ServerPath`, one capability at a time (`Forwarder`,
//! `Directory`, `Mailbox`): each operation is a tagged request the
//! workspace server answers on the same channel (citadel-multipath
//! `server::proto`).
//!
//! One request is in flight at a time (`&mut self`). While it waits, the
//! channel may also bring envelopes other devices forwarded here and expiry
//! receipts; those are kept, in order, for `recv` and `take_receipts`.
//!
//! The link must carry only server frames: whoever splits the C2S stream
//! hands this path the frames `is_server_frame` accepts, and the rest to the
//! workspace protocol. A foreign frame here is a wiring fault and is reported.

use super::rate_limited::{RateLimitBackoff, Sleeper};
use citadel_multipath::path::{
    Batch, Deposit, DeviceKey, Directory, ForwardOutcome, Forwarder, Listing, Mailbox,
};
use citadel_multipath::server::{Answer, Conversation, Expired, Op, Refusal, ServerFrame};
use citadel_multipath::wire::SealedEnvelope;
use citadel_multipath::{Cid, Cursor, DeviceId, Frame, FrameLink, LinkError, LinkHealth, Ttl};
use std::collections::VecDeque;

/// What the messenger sends through a `ServerPath` is one account's message
/// fanned out to that account's devices (M4): a direct conversation. Group
/// delivery does not go through the messenger yet.
const MESSENGER_SENDS: Conversation = Conversation::Direct;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum C2sError<E> {
    Link(E),
    /// The server answered, and declined.
    Refused(Refusal),
    /// The server's frame was not what the protocol allows here.
    Protocol(String),
}

impl<E: LinkError> LinkError for C2sError<E> {
    fn is_down(&self) -> bool {
        match self {
            C2sError::Link(e) => e.is_down(),
            C2sError::Refused(_) | C2sError::Protocol(_) => false,
        }
    }
}

pub struct C2sServerPath<L, Z> {
    link: L,
    next_id: u64,
    forwarded: VecDeque<Frame>,
    receipts: Vec<Expired>,
    backoff: RateLimitBackoff,
    sleeper: Z,
}

impl<L, Z> C2sServerPath<L, Z> {
    /// An operation the server answers `RateLimited` is tried again after `backoff`'s waits,
    /// on `sleeper`.
    pub fn new(link: L, backoff: RateLimitBackoff, sleeper: Z) -> Self {
        Self {
            link,
            next_id: 0,
            forwarded: VecDeque::new(),
            receipts: Vec::new(),
            backoff,
            sleeper,
        }
    }

    /// Expiry receipts the server sent this device since the last call.
    pub fn take_receipts(&mut self) -> Vec<Expired> {
        std::mem::take(&mut self.receipts)
    }
}

/// What one frame from the server was.
enum Read {
    Reply(u64, Result<Answer, Refusal>),
    Kept,
}

impl<L: FrameLink, Z: Sleeper> C2sServerPath<L, Z> {
    /// Publish this device's long-term key to the server's directory.
    pub async fn publish(&mut self, key: DeviceKey) -> Result<(), C2sError<L::Error>> {
        match self.call(Op::Publish { key }).await? {
            Answer::Published => Ok(()),
            other => Err(unexpected(&other)),
        }
    }

    async fn read(&mut self) -> Result<Read, C2sError<L::Error>> {
        let frame = self.link.recv().await.map_err(C2sError::Link)?;
        match ServerFrame::decode(&frame.0) {
            Ok(ServerFrame::Reply { id, answer }) => Ok(Read::Reply(id, answer)),
            Ok(ServerFrame::Forwarded(env)) => {
                self.forwarded.push_back(env.to_frame());
                Ok(Read::Kept)
            }
            Ok(ServerFrame::Expired(receipt)) => {
                self.receipts.push(receipt);
                Ok(Read::Kept)
            }
            Ok(ServerFrame::Request { .. }) => {
                Err(C2sError::Protocol("the server sent a request".into()))
            }
            Err(e) => Err(C2sError::Protocol(format!("not a server frame: {e:?}"))),
        }
    }

    /// `op`, asked again after a wait while the server answers `RateLimited`.
    async fn call(&mut self, op: Op) -> Result<Answer, C2sError<L::Error>> {
        let mut retry = 0;
        loop {
            match self.call_once(op.clone()).await {
                Err(C2sError::Refused(Refusal::RateLimited))
                    if retry + 1 < self.backoff.attempts =>
                {
                    self.sleeper.sleep_ms(self.backoff.delay_ms(retry)).await;
                    retry += 1;
                }
                answered => return answered,
            }
        }
    }

    async fn call_once(&mut self, op: Op) -> Result<Answer, C2sError<L::Error>> {
        self.next_id += 1;
        let id = self.next_id;
        let request = ServerFrame::Request { id, op }.encode();
        self.link
            .send(Frame(request))
            .await
            .map_err(C2sError::Link)?;
        loop {
            match self.read().await? {
                Read::Reply(got, answer) if got == id => return answer.map_err(C2sError::Refused),
                // A reply to a call that was abandoned mid-wait: not ours.
                Read::Reply(..) | Read::Kept => continue,
            }
        }
    }
}

fn unexpected<E>(answer: &Answer) -> C2sError<E> {
    C2sError::Protocol(format!("unexpected answer {answer:?}"))
}

impl<L: FrameLink, Z: Sleeper> FrameLink for C2sServerPath<L, Z> {
    type Error = C2sError<L::Error>;

    /// A raw envelope sent to the server is forwarded to its recipient.
    async fn send(&mut self, frame: Frame) -> Result<(), C2sError<L::Error>> {
        let env = SealedEnvelope::from_frame(&frame)
            .map_err(|e| C2sError::Protocol(format!("not an envelope: {e:?}")))?;
        self.forward(env.header.to_device, env).await.map(|_| ())
    }

    /// The next envelope forwarded to this device.
    async fn recv(&mut self) -> Result<Frame, Self::Error> {
        loop {
            if let Some(frame) = self.forwarded.pop_front() {
                return Ok(frame);
            }
            self.read().await?;
        }
    }

    fn health(&self) -> LinkHealth {
        self.link.health()
    }
}

impl<L: FrameLink, Z: Sleeper> Forwarder for C2sServerPath<L, Z> {
    type Error = C2sError<L::Error>;

    async fn forward(
        &mut self,
        to: DeviceId,
        env: SealedEnvelope,
    ) -> Result<ForwardOutcome, C2sError<L::Error>> {
        match self
            .call(Op::Forward {
                to,
                env,
                conversation: MESSENGER_SENDS,
            })
            .await?
        {
            Answer::Forwarded(outcome) => Ok(outcome),
            other => Err(unexpected(&other)),
        }
    }
}

impl<L: FrameLink, Z: Sleeper> Directory for C2sServerPath<L, Z> {
    type Error = C2sError<L::Error>;

    async fn devices(&mut self, cid: Cid) -> Result<Listing, C2sError<L::Error>> {
        match self.call(Op::Devices { cid }).await? {
            Answer::Devices(devices, revocations) => Ok(Listing {
                devices,
                revocations,
            }),
            other => Err(unexpected(&other)),
        }
    }
}

impl<L: FrameLink, Z: Sleeper> Mailbox for C2sServerPath<L, Z> {
    type Error = C2sError<L::Error>;

    async fn deposit(
        &mut self,
        to: DeviceId,
        env: SealedEnvelope,
        ttl: Option<Ttl>,
    ) -> Result<Deposit, C2sError<L::Error>> {
        match self
            .call(Op::Deposit {
                to,
                env,
                ttl,
                conversation: MESSENGER_SENDS,
            })
            .await?
        {
            Answer::Deposited(deposit) => Ok(deposit),
            other => Err(unexpected(&other)),
        }
    }

    async fn take(&mut self, after: Cursor, max: u32) -> Result<Batch, C2sError<L::Error>> {
        match self.call(Op::Take { after, max }).await? {
            Answer::Taken(batch) => Ok(batch),
            other => Err(unexpected(&other)),
        }
    }

    async fn ack(&mut self, up_to: Cursor) -> Result<(), C2sError<L::Error>> {
        match self.call(Op::Ack { up_to }).await? {
            Answer::Acked => Ok(()),
            other => Err(unexpected(&other)),
        }
    }
}

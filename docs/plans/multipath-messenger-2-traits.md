# MultipathMessenger, part 2: the crate

Back to the [index](multipath-messenger.md).

## 2.1 Shape

A new `no_std` + `alloc` crate, `citadel-multipath`. Business logic on the left, I/O on the right,
traits as the bridge (M8). It has no async runtime, no clock and no RNG of its own: time and
randomness come in through traits, so every decision runs deterministically in tests against real
in-memory implementations, and the same crate builds for `wasm32-unknown-unknown`.

```text
 Messenger (routing, fan-out, reliability)        <- pure, tested with in-memory paths
   │ PeerPath (per device)  ServerPath = Forwarder + Directory + Mailbox  NotifyPath
   │        └───────── FrameLink ────────┘   (Mailbox needs no link)    <- the I/O boundary
   ▼ TCP · TLS · QUIC · WebSocket · WebTransport · WebRTC DataChannel · in-memory
```

## 2.2 Links: bytes, health, nothing else

```rust
/// A reliable, ordered frame channel. Every transport implements this and nothing above it
/// knows which one it is.
pub trait FrameLink {
    type Error: LinkError;
    async fn send(&mut self, frame: Frame) -> Result<(), Self::Error>;
    async fn recv(&mut self) -> Result<Frame, Self::Error>;
    fn health(&self) -> LinkHealth; // Up { rtt_ms } | Degraded | Down { since }
}
```

**Reconnect lives here, below the messenger.** A `SupervisedLink<L, D: Dialer<L>>` wraps a link
and owns the redial, re-punch and rebind on a network change. It keeps the session and swaps only
the stream underneath, which is the SDK's unbuilt managed-mode stream swap (part 1.1). The
messenger sees `Down` then `Up` again on the same path and never re-plans because of it, which is
the property M8 asks for: a tower handover is invisible above the I/O boundary.

The traits carry no `Send` bounds: WASM is single-threaded. Native implementations add them, and
the executor stays behind the existing SBIO executor trait.

## 2.3 Paths

```rust
/// Direct to one device of the recipient (P2P).
pub trait PeerPath: FrameLink { fn device(&self) -> DeviceId; }

/// Hands an envelope to its device now if the device is reachable, and deposits it in the device's
/// mailbox if not (M5). "Relay" is kept for the SDK's transports (P2pPath::Turn, ServerRelay).
pub trait Forwarder {
    type Error: LinkError;
    async fn forward(&mut self, to: DeviceId, env: SealedEnvelope) -> Result<ForwardOutcome, Self::Error>;
}
/// ForwardOutcome::Forwarded | ForwardOutcome::Stored(Deposit): the server's M5 decision, reported back.

/// The device directory: every device of an account, with keys and presence.
pub trait Directory {
    type Error: LinkError;
    async fn devices(&mut self, cid: Cid) -> Result<DeviceSet, Self::Error>;
}

/// Store-and-forward for devices that are not reachable now. Deposits go to any device; `take`
/// and `ack` act on the caller's own device's mailbox. No link is required: the in-page agent's
/// local store, a tenant's Durable Object, a self-hosted server or anything else can be one.
pub trait Mailbox {
    type Error: LinkError;
    /// Idempotent on the envelope's `MessageId`.
    async fn deposit(&mut self, to: DeviceId, env: SealedEnvelope, ttl: Option<Ttl>)
        -> Result<Deposit, Self::Error>;          // Deposit { pointer, expires_at }
    /// Never deletes: an item stays until `ack` covers it.
    async fn take(&mut self, after: Cursor, max: u32) -> Result<Batch, Self::Error>;
    async fn ack(&mut self, up_to: Cursor) -> Result<(), Self::Error>;
}

/// A server connection offering every capability, plus the frames forwarded TO this device,
/// which arrive through `recv`. Implemented for anything that has all four.
pub trait ServerPath: FrameLink + Forwarder + Directory + Mailbox {}
impl<T: FrameLink + Forwarder + Directory + Mailbox> ServerPath for T {}

/// The notification subsystem, as seen by the SERVER (clients never send pushes, part 3.4).
pub trait NotifyPath {
    type Error: LinkError;
    async fn notify(&mut self, to: &PushTarget, notice: SealedNotice) -> Result<NotifyOutcome, Self::Error>;
}
/// A client without one (the desktop agent) passes `NoNotify`, an explicit no-op: never a default.
pub struct NoNotify;
```

Each capability has its own associated error, because each is implemented by different backends
that fail in their own ways; `LinkError` (is it down, or was this refused?) is the trait they share.
The messenger asks each piece for what it uses: directory lookups need `FrameLink + Directory`,
putting an envelope on a path `FrameLink + Forwarder + Mailbox`, the mailbox ack `FrameLink +
Mailbox`. Each capability has its own conformance suite (`conformance::mailbox`,
`conformance::forwarder`) that any implementation runs.

## 2.4 State, split by type (M1)

```rust
/// Shared by every device of one CID. Contains no key material.
pub struct Account { devices: DeviceSet, cursors: BTreeMap<DeviceId, Cursor>,
                     send_seq: BTreeMap<DeviceId, Seq>, delivered: Frontiers, read: ReadMarks }

pub trait AccountState {
    async fn load(&self, cid: Cid) -> Result<Versioned<Account>, StateError>;
    /// Compare-and-swap: fails with `Conflict` if another device committed first.
    async fn commit(&self, cid: Cid, expect: Version, next: Account) -> Result<Version, StateError>;
}

/// Per device, never shared: ratchets and this device's ML-KEM key.
pub trait DeviceCrypto {
    fn device(&self) -> DeviceId;
    fn seal_for(&mut self, to: &DeviceKey, plain: &[u8]) -> Result<SealedEnvelope, CryptoError>;
    fn open(&mut self, env: &SealedEnvelope) -> Result<Plain, CryptoError>;
}
```

The boundary that enforces "same CID, same state, minus crypto" is the types: `Account` has no
field that can hold a key, and nothing in `DeviceCrypto` returns one. Where the shared state lives
is the implementation's business: the server for the account record, each device's store for its
crypto.

## 2.5 The messenger

```rust
pub struct Messenger<S: ServerPath, P: PeerPath, A: AccountState, C: DeviceCrypto, K: Clock> { … }

impl<…> Messenger<…> {
    /// Fans out to every device of `to` (M4). Returns once every device is Delivered or Stored.
    pub async fn send(&mut self, to: Cid, body: Body, opts: SendOpts) -> Result<Report, SendError>;
    /// Wake path: open a notice, take what it points at, ack, return the plaintexts.
    pub async fn on_notice(&mut self, notice: SealedNotice) -> Result<Vec<Received>, RecvError>;
    /// Steady path: a frame arrived on any path.
    pub async fn on_frame(&mut self, from: PathId, frame: Frame) -> Result<Vec<Received>, RecvError>;
}
pub struct SendOpts { pub ttl: Option<Ttl>, pub preview: PreviewPolicy }
pub struct Report { pub per_device: Vec<(DeviceId, Outcome)> } // Delivered{path} | Stored{deposit} | Failed{why}
```

**Reliability is end to end.** Every envelope carries `(sender device, seq)` and a 128-bit
`MessageId`. The sender keeps it in its outbox until the **recipient device** acknowledges it,
whichever path delivered it. The receiver deduplicates by `MessageId` and orders by `seq`. A
message that went direct, timed out and was then deposited arrives twice and is delivered once.

## 2.6 `plan()`: the whole routing policy, pure

```rust
pub fn plan(peer: Option<LinkHealth>, server: LinkHealth, presence: Presence) -> Plan;
```

| Peer path to this device | Server path | Device presence (from server) | Plan |
|---|---|---|---|
| Up | any | any | **Direct** (today's fast path: one branch) |
| absent, Down or Degraded | Up | Online | **Forward** (server may still answer Stored, M5) |
| absent, Down or Degraded | Up | Offline | **Mailbox** (deposit, server notifies) |
| absent or Down | Down | any | **Hold**: keep in the outbox, re-plan when a path comes Up |
| Degraded | Down | any | **Direct**, with a retry timer |

`Hold` is not a failure: the outbox is durable, and the message goes out on the next `Up`. A
`Failed` outcome happens only when the recipient's TTL expires undelivered, and the sender is told.

Tests: one table-driven test per row, plus a property test that every message is eventually
Delivered or reported Expired under random path flapping, using the in-memory paths and a
deterministic clock.

# MultipathMessenger, part 3: mailbox and notices

Back to the [index](multipath-messenger.md).

## 3.1 Wire types

| Type | Shape | Notes |
|---|---|---|
| `MessageId` | 16 random bytes | Dedupe key end to end; deposit is idempotent on it. |
| `Seq` | `u64` per (sender device → recipient device) | Order; dense, no gaps on the sender. |
| `SealedEnvelope` | `{ id, from_device, to_device, seq, kind, ttl?, ct }` | `ct` sealed to the recipient device (3.2). |
| `Cursor` | `u64` per recipient device, assigned by the server | Mailbox position; `take(after)`, `ack(up_to)`. |
| `Pointer` | `(DeviceId, Cursor)` | What the owner called "a pointer to the value". |
| `SealedNotice` | `{ kem_ct, aead_ct }` | Instruction + preview, sealed to the device (3.5). |

Everything is encoded with CBOR like the rest of the wire, and versioned with a leading byte so a
new field never breaks an old reader.

## 3.2 What the mailbox stores, and why it is sealed per device

A live ratchet key may have rotated by the time a sleeping phone wakes. So a mailbox item is
sealed to the recipient **device's long-term ML-KEM-768 key** (published in the device directory,
signed by the account), not to the live session, the same role as Signal's prekeys. The server
holds only ciphertext and routing metadata. On wake the device opens the items, then resumes or
re-keys its session.

Fan-out (M4) means one sealed copy per recipient device. Storage grows with device count; the
quota in 3.3 bounds it.

## 3.3 Mailbox semantics (server side)

```rust
pub trait MailboxStore {
    async fn deposit(&self, to: DeviceId, env: SealedEnvelope, expires_at: Instant)
        -> Result<Deposit, StoreError>;        // idempotent on env.id
    async fn take(&self, dev: DeviceId, after: Cursor, max: u32) -> Result<Batch, StoreError>;
    async fn ack(&self, dev: DeviceId, up_to: Cursor) -> Result<(), StoreError>;
    async fn expire(&self, now: Instant) -> Result<Vec<Expired>, StoreError>;
}
```

- **TTL (M2).** `effective = min(sender_ttl.unwrap_or(max), mailbox.max_ttl)`. `mailbox.max_ttl`
  is a **required** key in the workspace TOML (PCND: no default; the server refuses to start
  without it); ours is 24 h. `Deposit` returns the expiry actually applied.
- **Taking is fetch-then-ack.** `take` never deletes. `ack(up_to)` deletes everything at or below
  the cursor, atomically. A device that crashes after `take` and before `ack` gets the same items
  again; the messenger drops them by `MessageId`. This is the fix for today's peer mailbox, which
  is drained before delivery is confirmed (part 4, gap 4).
- **Only the intended device can take.** `take`/`ack` are served only on that device's
  authenticated session, and only that device can open the ciphertext.
- **Expiry tells the sender.** An expired item becomes an `Expired { id, to_device }` receipt
  deposited in the sender device's own mailbox, so the sender's `Report` can turn into `Failed`.
- **Quota.** Per recipient device: item count and bytes, both from TOML (required). A deposit over
  quota is refused with a typed error the sender sees; nothing is silently dropped.
- **Atomicity.** The SDK's byte map has no transactions or TTL (part 1.5), so this is its own
  trait. The tenant implementation uses DO SQLite inside `transactionSync`: one row per item,
  indexed by `(device, cursor)` and by `expires_at`, never a whole-queue blob.

## 3.4 Who sends notices: the server, until the item is taken

Web Push needs the subscription endpoint and the server's signing key; APNs and FCM need server
credentials. A client holding those would leak them, so **only the server notifies**. The sender's
"attempt" is the deposit: once the server acknowledges it durably, the server owns delivery.

The notifier loop, per recipient device:
1. On a deposit for a device with no live session, schedule a notice.
2. **Coalesce:** one pending notice per device; a new deposit raises its `up_to`, it does not add a push.
3. Send `Fetch { up_to }`. Retry on 0 s, 30 s, 2 min, 10 min, then hourly, with jitter, until the
   device acks past `up_to` or every item it covers has expired. A permanent provider error
   (endpoint gone) unregisters that target and stops.
4. A device that connects normally takes and acks; the pending notice is cancelled.

The retry schedule is configuration, not a constant, and the loop's state is stored, so a restarted
or evicted Durable Object resumes it.

## 3.5 The notice: an instruction plus a sealed preview (M3)

```rust
pub enum Instruction { Fetch { up_to: Cursor }, Ring { call: CallId, expires_at: Instant },
                       Revoke { ids: Vec<MessageId> } }
pub struct Preview { sender: DisplayName, kind: Kind /* text|file|call|reaction */,
                     size: u32, sent_at: Instant, snippet: BoundedStr<PREVIEW_SNIPPET_MAX> }
pub struct Notice { pub instruction: Instruction, pub preview: Option<Preview> }
```

- Sealed with ML-KEM-768 + AEAD to the recipient device. The push service sees only size and timing.
- **Size budget.** Web Push allows about 4 KB. The ML-KEM-768 ciphertext is 1,088 bytes, plus AEAD
  overhead, which leaves roughly 2.9 KB for the encoded notice. `PREVIEW_SNIPPET_MAX` is set so the
  worst-case notice fits, and a test asserts the bound.
- **Who builds the preview.** The server never sees plaintext, so the **sender** seals the preview
  per recipient device alongside the envelope, and the server stores it with the item for the
  notifier to use. A coalesced notice carries the newest item's preview plus a count.
- **What the preview shows (M11).** Sender and kind by default. The snippet is filled in only when
  the recipient has opted in; the opt-in lives in that recipient's account state, so senders
  read it from the device directory.
- Browsers revoke push permission for silent pushes, so every notice must produce a visible
  notification. The service worker opens the notice, shows the preview, and fetches.

## 3.6 Device registration

A device registers on its authenticated session:
- its ML-KEM public key, signed by the account;
- zero or more push targets (Web Push subscription, APNs or FCM token);
- its platform.

Removing a device deletes its mailbox and push targets. The device directory (`ServerPath::devices`)
returns keys and presence, so senders can fan out without a second round trip.

## 3.7 Sound (M13)

Each notice kind declares whether it may sound, as data on the kind, not a branch in code:

```rust
pub struct NoticeKindPolicy { pub background_beep_on_notification_emission: bool }
```

- The flag is false unless the kind sets it (owner decision M13): most notices are silent.
- **Mentions** (a direct `@user`, `@everyone`, or `@<subset>` that includes this member) arriving
  while the app is backgrounded play one distinct, subtle chime: soft, short, and recognisable,
  never an alarm. It is one asset, shipped with the app, with a volume ceiling.
- Coalescing applies to sound too: one chime per burst, not one per message.
- **Platform limits.** A page that is open but hidden can play the chime itself (Web Audio,
  allowed once the user has interacted with the page). A closed PWA can only show the
  notification, which sounds with the OS default; browsers do not let a service worker choose a
  sound. Native shells (APNs, FCM) carry the chime as the notification's sound file. The
  preview's `kind` tells the device which case applies, so the decision stays on the device.

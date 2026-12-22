# Two agents, make before break

Status: not to be built. Input to the multi-connection protocol design (several connections per
account, each with its own ratchet, multiplexed streams, and a per-account log read through
per-connection cursors), which removes the writer lease, the handover and the takeover wait at the
root. Kept so that design can absorb what applies. First written 2026-12-22.

It would replace the grace-then-lease fallback of #523, which waits 5 s and then up to 30 s. Owner decisions: every browser keeps an encrypted copy, and the
switch has no downtime in either direction.

## Rule

The page works at once on whichever agent is ready. A better agent takes over only once it is
fully up, and the cut-over is atomic: it uses the existing handover (records, kept sessions,
requests held). Losing an agent never waits on a timer, because the other one is already warm.

## What blocks "both warm" today

1. **One device, two agents.** The server keeps one session per *(account, device)*
   (`citadel_proto` `session_map.rs`; several devices are fine, docs/MULTI-DEVICE-SESSIONS.md).
   The handover moves the account file, device key included. So the two local agents present the
   same `DeviceId`, and the second connect displaces the first (`session_manager.rs` "already
   connected").
2. **One writer, by timed lease.** Records have a single writer, guarded by `WriterLease`
   (AGENT-HANDOVER.md §2). Nothing releases the lease on a quit: the browser learns that the
   writer is gone only when the 30 s TTL runs out.
3. **No copy without prior use.** A browser gets a copy only if its own agent held an account
   first (`everUsed`).

## Resolution

1. **The browser agent becomes a second device of the account** ("standby device"). On first
   contact the desktop agent enrols it, the way pairing does (`kernel/pairing`): it issues a device
   certificate and seals the account's RE-VFS roots to it. The confirmation-code step is skipped,
   because both agents are on this machine and talk over the authenticated handover channel.
   Both then sign in at the server at once. Every P2P message already fans out to every device
   under one `MessageId` (MULTI-DEVICE §P2P), so the standby is warm: it receives everything, and
   a duplicate is dropped by `MessageId`.
2. **Writing stays single, but it is handed over, not timed out.** The standby writes only its
   device-scoped records (its kept session, mailbox key). Account records still come from the
   writer's mirror.
   - **Graceful quit:** the desktop agent releases the lease on shutdown (new `ReleaseLease`,
     sent before its sockets close).
   - **Crash:** the page sees the socket close, then asks the server whether the desktop agent's
     *device* still has a session for the account (`of_cid`). If none, the writer is dead, and the
     browser takes the lease with that answer as proof. If the server still holds it (a hung
     agent), the existing hold window applies. The server is the arbiter, so a desktop agent that
     is alive but unreachable from the page never yields two writers.
3. **Every browser keeps the encrypted copy** (owner decision 1). Mirrors run for every browser,
   not only after prior use. The standby's copy is sealed under a key derived only with the
   password or passkey (the PRF), and removed on sign-out.

## Cut-overs

- **Browser to desktop:** the desktop agent signs in as its own device, says "up", then the
  handover runs. The page's sockets move, and requests are held for that move only (milliseconds).
- **Desktop to browser:** the standby is already signed in. On a release or a proven death the
  page rebinds its leader client to the worker. No sign-in and no lease wait.
- **Calls:** call media is bound to one device's P2P channel. It reopens on the new device
  explicitly (rule P6, connection-identity lane). Keeping the media flowing seamlessly is not
  feasible without a dual-path call, so that is out of scope.

## Proof

An e2e that counts a gap. A peer sends one message every 100 ms with sequence numbers while the
page switches each way: no number missing, none twice, and the largest gap between two
arrivals stays under 1 s. Negative controls: no release on quit, so the gap grows past 30 s;
and standby enrolment off.

## Open questions for the owner

- **Visible devices:** the standby device appears in the account's device list as "This
  computer, browser". Is that acceptable, or should it be hidden?
- **Agent work:** enrolment without a code between same-machine agents, the `ReleaseLease`
  request, and a server query for whether a device is signed in all need agent and server work
  (a later release than 0.15.35).

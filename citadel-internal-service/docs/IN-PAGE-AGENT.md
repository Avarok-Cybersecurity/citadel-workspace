# The in-page agent

Desktop keeps the installed agent: `citadel-internal-service` on `wss://127.0.0.1`, reached by
the page's WASM client over a loopback WebSocket. A phone cannot install it. On mobile, the
same agent is compiled to `wasm32-unknown-unknown` and runs in a dedicated Web Worker that
the page owns. This note says what was split, what is cfg'd or abstracted, how the worker
speaks the agent protocol, and what is still missing before mobile ships.

Status: spike (owner approval 2026-12-03). Proven end to end in Chromium and WebKit (see
"Evidence"), including direct P2P through a page-held WebRTC bridge and `wss://` dials by
hostname; not wired into the UI.

## Shape

```
page (main thread)                         dedicated Worker
------------------                         ----------------
UI -> WASM client  --AgentTransport-->     agent-worker.js -> wasm agent
      (citadel-internal-service-              CitadelWorkspaceService<WorkerPortInterface>
       wasm-client)                           + citadel_sdk node (no default features)
                                              C2S: WebSocket from the worker
RtcPageHost  <--MessagePort (rtc bridge)-->  PortRtcHost (the SDK's RtcHost)
  RTCPeerConnection + data channels           P2P: direct over the page's channels
                                              (server relay when there is no host)
```

The page never sees a different protocol. The WASM client sends the same JSON
`InternalServicePayload` frames it sends over the loopback socket. Only the carrier changes.

## 1. The target-independent core

The request handlers, the kernel (`CitadelWorkspaceService<T: IOInterface, R>`), the
supervisor and the response routing are the same code on both targets. They were already
generic over `IOInterface`. What made them native-only was the runtime they called directly.
That now goes through one seam, `citadel-internal-service/src/rt.rs`:

| Use | native | wasm32 |
|-----|--------|--------|
| `spawn` | `citadel_io::spawn` (tokio) | the same, `spawn_local` |
| `spawn_blocking` | tokio's blocking pool | runs inline, in a spawned task |
| `spawn_into(JoinSet)` | `set.spawn` | `set.spawn_local` |
| timers (`time::*`, `timeout_at`) | tokio | wasmtimer, via `citadel_io::time` |
| wall clock | `std::time` | `web_time` (std panics on wasm32) |
| `lookup_host` | tokio DNS | IP literals only; a name is reached as a `wss://` URL, which the browser resolves |
| `fs::{read, remove_*}` by host path | tokio fs | `Unsupported`; received files and staged uploads go through kernel/files instead (see Files) |

About 100 files changed mechanically, from `tokio::{spawn,time}` / `std::time` to these.
Nothing else in a handler changed. `agent_node::configure` is now the single source of the
node's settings (vault, P2P key identity, STUN, backend, `NodeType::Peer`, maximum security
level, link mode). Native `main` and the worker both call it.

### Build

- `citadel-internal-service/Cargo.toml` splits dependencies by target.
  - Native: tokio net/fs/process, if-watch, the updater (reqwest, sigstore,
    citadel-release-signature, tempfile), and the SDK with `std`, `filesystem` and
    `multi-threaded`.
  - wasm32: tokio rt/macros/sync, wasmtimer, and the SDK **without default features**.
- The workspace `citadel_sdk` dependency is now `default-features = false`. Every native
  member names `std` and `filesystem` itself, so native builds resolve the same SDK features
  as before. This change was needed because the SDK's `std` puts Argon2 in parallel mode,
  which spawns threads; in the worker the first registration panicked with "failed to spawn
  scoped thread". The SDK's own browser build (`ci/wasm-clippy.sh`) uses
  `--no-default-features` for the same reason.
- The new crate `citadel-internal-service-wasm-agent` is a cdylib for wasm32 and an rlib
  natively. Its configuration and envelope are pure and tested natively. Its Worker glue is
  wasm32-only.

```
wasm-pack build citadel-internal-service-wasm-agent --target web --release
```

## 2. What is cfg'd or abstracted

| Native piece | In the worker | Production follow-up |
|--------------|---------------|----------------------|
| Network monitor (`if-watch`, supervisor `NetworkWatch`) | the page forwards `online`/`offline`, `navigator.connection` `change` and the page shown again as `network_hint` messages (typescript-client `network-signals.ts`); the supervisor watches them through `NetworkHints` (`with_network_hints`), so its watch always opens | none |
| Account store (SDK filesystem backend) | SDK `BackendType::Opfs` or `IndexedDb` (see Storage); `in_memory` for a session nothing should outlive | none |
| Agent's own on-disk records: RE-VFS vault, peer key pins | `kernel/browser_records.rs`, beside the accounts in the same store | none |
| Browser upload staging, received files | `kernel/files`: the same rules over the browser store (see Files) | none |
| Process spawning: updater, `updates_handoff`, app host ports | not compiled; `updates_in_page.rs` never fires, and `UpdateGetStatus` reports "updated with the page that serves it" | none: the deploy is the update |
| App egress (`apps/net/system`) and well-known identity fetch (`HttpsWellKnownFetch`) | not compiled | browser `fetch` behind the existing traits |
| `wss://` URL endpoints in Register/Recover | dialled by the browser (SDK `WasmIO::connect_endpoint`); `required` refuses `ws://` | none |
| DNS | a `host:port` name is refused (`rt::address_literal`); a `wss://host/` URL is resolved by the browser as it dials | none |
| WebRTC | no `RTCPeerConnection` in a worker: the page holds it (see "WebRTC") | none |
| This computer's CPU and memory (`kernel/machine/system.rs`) | not compiled: `MachineStats` answers for the agent alone, `machine: None`, and the greeting's `machine_stats` is false | none: a page may not read them |
| Logs | `tracing` to `console.log` (`wasm-agent/src/console.rs`) | level from config |

## 3. The worker protocol

It is the same `InternalServiceRequest`/`Response` protocol, carried by `postMessage`. Each
frame is the JSON text of one `InternalServicePayload`, exactly as on the WebSocket. Around
the frames is an envelope (`wasm-agent/src/envelope.rs` and `typescript-client
src/transport/agent-envelope.ts`):

```
page  -> agent  {kind:'start', config:{stun_servers:[3],
                   backend:{kind:'opfs',root}|{kind:'indexeddb',database}|{kind:'in_memory'},
                   server_certificate:'required'|'self_signed_accepted', store_lock_wait_ms,
                   role:{kind:'active',lease_ttl_ms}|{kind:'standby'},
                   webrtc:'page_host'|'none',
                   direct_path:{probe_interval_ms, probe_timeout_ms, ack_timeout_ms}},
                 rtc_port?: MessagePort}   // transferred; present exactly when page_host
page  -> agent  {kind:'frame', data:'<InternalServicePayload JSON>'}
page  -> agent  {kind:'network_hint', reason:'online'|'offline'|'connection_changed'|'shown'}
agent -> page   {kind:'ready'} | {kind:'frame', data} | {kind:'fatal', reason}
              | {kind:'store_held', store}
```

## Storage

A desktop agent keeps its accounts, ratchets, conversations, ILM queues, peer key pins and
RE-VFS vault on disk, and its sessions in one long-lived process. The in-page agent keeps the
same things in the browser, so a reload, a closed tab or a killed PWA reopens signed in.

- **Where.** The page chooses with `probeAgentStore` (typescript-client
  `transport/agent-store.ts`): OPFS where a file in it can be written, IndexedDB where it cannot
  (WebKit refuses OPFS in some contexts, private windows among them), and `null` where neither
  exists. The SDK's `citadel_user::backend::browser` implements its `FileIO` over both, in a
  window or a Worker. Everything the account backend persists, including LocalDB (and so the
  conversation store and ILM queues) and the R1 client resume token, lands there.
- **The agent's own records** (`kernel/browser_records.rs`) sit under `agent/` in the same
  store: peer key pins, the RE-VFS vault key, and kept sessions.
- **Kept sessions** (`kernel/kept_sessions`). The installed agent keeps a resume credential in
  memory only. The in-page agent cannot: its process ends with the tab. It therefore stores, per
  full session holding a resume credential, the credential (`ResumeCredential::to_stored`, SDK)
  and the connect parameters. At start it signs each one in again with `SignInFactors::resume`,
  with no password and nobody to ask, and records the session with no window attached. The page
  claims it with `ClaimSession`, as it claims any orphan. The shelf follows the session map: a
  session is put on it after a sign-in or a reauth change, and taken off when it ends
  (`prune_cid_scoped_state`). An expired or refused credential is dropped. One writer applies
  changes in order.
- **One agent per store.** Before it builds the node, the worker takes the Web Lock
  `citadel-agent-store/<kind>/<name>` (`src/store_lock.rs`) and holds it until it ends. A
  second tab's worker over the same store waits `store_lock_wait_ms` (a reloading tab lets go
  as its old worker ends), then answers `store_held` and never starts. The page reaches the
  existing agent through the leader tab instead (`AgentStoreHeldError`).
- **Eviction.** `storagePersistence` reports whether the store is persistent, and
  `requestPersistentStorage` asks for it. Call that only on a user's decision, such as "keep me
  signed in on this device", because some browsers prompt or grant only on a gesture. The answer
  `may_be_evicted` is the UI's cue to say the device may clear the account.

### Files

The in-page agent sends, receives and holds files as the installed one does, through the same
request handlers: `kernel/files` has one trait, `AgentFiles`, kept by host.rs on a disk and by
store.rs in the browser store. The SDK stores what arrives through its `FileStore`, over either.

- Files go a chunk at a time, in and out: a page stages an upload with `StageUploadChunk` and
  reads a received file with `ReadPulledFileChunk`, so no file has to fit in memory.
- Room is asked for before a file is begun (`navigator.storage.estimate()`), counting what other
  files have been promised; a file there is no room for is refused in words.
- An interrupted transfer starts again; nothing of it is kept.
- A received file never replaces another: the second "photo.png" is "photo (1).png".
- Files are kept in the clear, as the account files beside them are. Everything goes through
  `BackendType::file_store()`, which is where sealing would be added.
- Deleting an account deletes its files: received (its ledger says which), staged, and held for
  its peers.
- What a browser cannot do is open a file in another program or show it in a folder:
  `ReceivedFileAction` answers `NoFilesystem`, and the page offers a download.
- Files follow the accounts to the installed agent: docs/AGENT-HANDOVER.md, "Files".

### Worker side

- `worker/agent-worker.js` queues messages while the module loads. It then calls
  `attach(queue)`, which replays the queue and takes over `onmessage`. `start` is honoured
  once; a second `start` is fatal.
- The node and service run inside one `LocalSet`, because the service spawns tasks before
  the node exists.
- `WorkerPortInterface` is the `IOInterface`. It yields exactly one connection: the owning
  page.
  - `CALLER_CAN_ALREADY_READ_LOCAL_FILES = false`, the same as the loopback socket.
  - `handshake_origin` is the worker's own `location.origin`. Nothing the page posts can set
    it.
- Panics and the node ending are posted as `fatal`.

### Page side

`typescript-client src/transport` holds `AgentTransport`, and selection is explicit (PCND).
`createAgentTransport` throws on a missing or unknown `kind`, an empty URL, or a
non-positive or non-finite `readyTimeoutMs`. `InternalServiceWasmClient` now takes
`transport` instead of `websocketUrl`. There are two transports:

- `loopback-websocket`: `wasm.init(url)` and `wasm.restart(url)`. Behaviour is unchanged.
- `worker`:
  - It creates the worker, sends `start`, and waits for `ready` within the bound. Otherwise
    it terminates the worker and rejects.
  - It then calls `wasm.init_with_port(port)`.
  - The port holds frames until the client attaches, and again while it is detached for a
    restart.
  - After `ready`, it closes on `fatal`, on a worker error, or on anything outside the
    envelope.
  - `reconnect` re-binds the live worker, which holds the sessions, and starts a fresh one
    only if the worker died.

The WASM client (`citadel-internal-service-wasm-client`) gained a carrier module.
`carrier/ws.rs` is the WebSocket pump, moved unchanged from `init_inner`. `carrier/port.rs`
calls the page's `AgentFramePort` (`send` / `attach` / `detach`). The two share frame
decoding and the death report (`carrier/mod.rs`), so either carrier reaches the same
connector and the same `onWasmWebSocketDisconnected`.

## WebRTC: the page holds the connections

`RTCPeerConnection` does not exist in a dedicated worker in Chromium or WebKit. The SDK's hole
punch no longer touches it: it speaks to an `RtcHost` (Citadel-Protocol `wasm_rtc_host.rs`,
SBIO), chosen by `WasmClientConfig::rtc_host`. `PageRtcHost` holds the connection in its own
realm (the SDK's browser default, for a node on a page); `NoRtcHost` has none, so peers stay on
the relay. The worker configures its host explicitly from `config.webrtc` (no default):

- `page_host`: `PortRtcHost` (`wasm-agent/src/rtc_bridge*.rs`) forwards each call over a
  dedicated MessagePort to `RtcPageHost` (`typescript-client src/transport/rtc-page-host.ts`),
  which owns the `RTCPeerConnection` and its data channels. The transport creates the
  MessageChannel, keeps port1 for the host and transfers port2 in `start`.
- `none`: `NoRtcHost`. A config of `page_host` without a port, or `none` with one, is fatal.

The bridge's messages are `rtc_wire.rs` / `rtc-page-types.ts`:

```
worker -> page  {op:'create', peer, ice_servers, role, unreliable}
                {op:'offer'|'accept'|'answer'|'open', id, peer, ...}   answered by id
                {op:'send', peer, channel, data:ArrayBuffer}           transferred
                {op:'close_channel', peer, channel} | {op:'close', peer}
page -> worker  {kind:'reply', id, error, description}
                {kind:'message', peer, channel, data:ArrayBuffer}      transferred
                {kind:'closed'|'error', peer, channel, ...}
```

Bytes cross the port as transferred `ArrayBuffer`s: the port never copies them; each is copied
once out of (or into) wasm memory, as an in-page channel's are. `open` is answered once the
channel is open, or with an error if it closes or ICE fails; the worker bounds every answer at
45 s (`PAGE_REPLY_TIMEOUT`), after which the punch fails and the relay stays. Event delivery and
request bookkeeping are pure (`rtc_core.rs`) and unit-tested natively; the page host is tested
against scripted peer connections, including that a received buffer is transferred, not copied.

The relay fallback is unchanged: a failed punch (no host, no page answer, ICE failure) is
reported `PunchFailed`, and the connection stays on `server_relay`.

A later option, where a browser supports it: transfer the `RTCDataChannel` itself to the worker
(transferable data channels) instead of bridging each send over the port. The `RtcHost` seam
would take it without changing the SDK's hole punch; WebKit and Chromium do not both ship it yet.

### A direct path is earned, and lost, by probes

An open data channel proves nothing (a page host that drops sends, a middlebox that passes the
handshake and blackholes the rest). So a channel starts as a candidate that carries no traffic
and is not the connection's route (Citadel-Protocol `peer::direct_probe`, `direct_probe_link`,
`misc::wasm_direct_probe`):

- Promotion: a probe, an 8-byte nonce sealed under the peer session's ratchet, goes out over
  the channel; the peer answers it over its own end of the same channel; only that answer
  promotes the channel to `direct`. A forged, altered or replayed probe fails the seal. No
  answer within `probe_timeout`: the candidate is closed, the attempt reports `ProbeFailed`, and
  traffic stays on the relay throughout.
- Demotion: after promotion the probes go on. When no probe has been answered for
  `probe_timeout`, or a message has waited `ack_timeout` for its ack, or the channel closes, the
  route falls back to the relay (`fall_back_to_server_relay`), which re-sends every message not
  yet acknowledged (the existing direct journal, re-sealed); the receiver drops copies it
  already delivered, so nothing is lost and nothing arrives twice.
- Thresholds are explicit config (`direct_path`, required). The values used here are the SDK's
  `DirectPathPolicy::CONSERVATIVE`: probe every 2 s, timeouts 10 s for probes and acks (five
  missed probes before a demotion, so a briefly stalled mobile link does not flap; a message
  waits at most about 10 s for its re-send). The SDK has no default: every node is built with
  a policy (`NodeBuilder::with_direct_path`), and production nodes pass
  `PRODUCTION_DIRECT_PATH_POLICY`, these values.
- Native routes take the same policy (`NodeBuilder::with_direct_path`). Their hole punch is
  already a sealed round trip, so the policy sets the P2P QUIC keep-alive (every probe
  interval) and idle timeout (the shorter timeout); a silent route closes, falls back and
  re-sends its journal. The desktop agent takes the policy on `--direct-path`
  (`INTERNAL_SERVICE_DIRECT_PATH`), required; its installers ship the production values.

## Evidence

How it was proven, and the negative controls: [IN-PAGE-AGENT-EVIDENCE.md](IN-PAGE-AGENT-EVIDENCE.md).

## Assumptions

- A dedicated worker per page. A shared worker would let tabs share one agent, as the
  loopback agent is shared, but SharedWorker support on iOS is recent and its lifetime in the
  background is not something this spike tested.
- `self_signed_accepted` is only for loopback test servers. Production uses `required`,
  which means `wss://` only; the SDK refuses `ws://` under `required`.
- A resume credential stored at rest in origin storage is as strong as the browser's
  protection of that origin's data. It is bound to the device key inside it, lasts at most the
  server's resume lifetime, and is revocable server-side.

## Remaining for production mobile

- Web Push to wake the agent: a closed tab has no worker.
- iOS Add to Home Screen onboarding, which push and persistent storage need.
- Cross-signing a new device by QR from an existing one (approved as next).
- Egress and well-known fetch listed in §2.
- UI wiring: choose `worker` on mobile and `loopback-websocket` on desktop, explicitly.

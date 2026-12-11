# One source of credentials: the installed agent and the in-page agent

The page prefers the installed agent (loopback WebSocket) and falls back to the in-page agent
(docs/IN-PAGE-AGENT.md) on every platform when none answers. Both keep the same accounts. This
note says how they share them without two writers, and how a person moves between them without
typing a password.

Status: design, 2026-12-04, built on `feat/mobile-persist`.

## 1. One backend, one record format

Both agents are the same kernel over the SDK's `FileIOBackend`. The installed agent writes
through `StdFileIO` under its data dir; the in-page agent writes through `OpfsFileIO` or
`IdbFileIO`. Account files are the same bytes either way (`ClientNetworkAccount`
serialisation). The agent's own records are the same bytes too: one `FileIO` record per kind,
chosen per backend by `*_for(backend)` (pins, vault, identity), with only the directory
differing:

| Record | installed agent (`<data dir>/`) | in-page agent (`<root>/agent/`) |
|---|---|---|
| accounts | SDK layout, unchanged | SDK layout, unchanged |
| peer pins | `peer-identity-keys/peer-identity-keys.json` | `peer-identity-keys.json` |
| device standings | `device-standings/device-standings.json` | `device-standings.json` |
| RE-VFS vault keys | `revfs-vault/revfs-vault.key` | `revfs-vault.key` |
| identity | `identity/identity.json` | `identity.json` |
| kept sessions | memory only (kernel/resume) | `sessions/<cid>.session` |
| mailbox key pairs | `mailbox-keys/mailbox-keys.bin` | `mailbox-keys.bin` |
| handover manifest | `handover/handover.json` (new) | `handover.json` (new) |

Nothing existing moves. An installed agent with no manifest reads as "lease generation 0, no
stamps", and the first export stamps what it finds (migration test:
`handover::tests::an_existing_install_exports_without_a_manifest`).

Handover never copies paths. It moves typed records (`AccountRecordKey`): an account by CID,
a kept session by CID, an account's mailbox key pair by CID, the identity, the pins, the device
standings, the vault key. A request cannot name a file. The mailbox key pair is this device's: it moves between the
device's two agents with its account and never to another device, which makes its own when it
enrols (kernel/mailbox_keys). The device standings (kernel/p2p_kex/standings) move before
the accounts: a session that signs in with no standing signs as the identity, so the standing
has to be there first. A standby refuses a standings book it cannot read rather than store one
the agent would refuse to start over.

The vault holds keys, not one key (kernel/revfs_seed/keyring.rs): this agent's current key, then
any adopted from the device's other agent. It moves before the accounts, and an importer adds the
incoming keys after its own instead of refusing a different one, so two agents that each drew a
key converge. An account's roots open under any key held; at the account's next sign-in they are
sealed again under the current key. Old keys stay in the vault, so a crash between the two steps
loses nothing. `HandoverRefusal::VaultDiffers` is no longer answered.

## 2. One writer at a time: the writer lease

```
WriterLease { holder: InstalledAgent | InPageAgent, generation: u64, expires_at_ms: u64 }
```

- Each side keeps the last lease it knows of in its manifest.
- Taking the lease sets `generation = max(own, incoming) + 1`. It is refused while another
  holder's lease is unexpired (`LeaseHeld`). The rule is pure and unit-tested
  (`handover/lease.rs`).
- The in-page agent takes the lease when it starts as the active agent. Its Web Lock
  (`citadel-agent-store/<kind>/<name>`) already keeps a second tab out; the lease extends that
  exclusion to the installed agent. A worker that finds the installed agent's lease unexpired
  refuses to start (`fatal: lease_held`), and the page reaches the installed agent instead.
- The installed agent takes the lease when a page hands over to it (`ImportAccountRecords`
  with `TakeLease`), and renews it with every mirror (below). The browser's copy of the lease
  is renewed by the same mirror, so the browser sees it expire only when mirrors stop.

## 3. What moves, and generations

Account-level records move: account files (credentials, peer list, the device signing key the
SDK already keeps there), identity, peer pins, the vault key, and each live session's resume
credential (as a kept-session record). Live session ratchets never move. An account file still
carries the session toolset it last wrote, but sign-in replaces it
(`ClientNetworkAccount::on_session_init`), so the side taking over signs each session in again
with its resume credential, exactly as the in-page agent's reload restore does.

Each record carries `RecordGeneration { lease, seq }`, ordered lexicographically.

- A side stamps lazily, at export: a record whose digest differs from its manifest stamp gets
  `(current lease generation, next seq)`. An unchanged record keeps its stamp.
- An import writes each incoming record whose generation is newer than the local stamp, and
  keeps the local one otherwise. Newest wins.
- Two different records at the same generation can only come from two writers under one
  lease. The import refuses the whole set with `TwoWriters`: nothing is written and the page
  is told (no silent pick).

`merge` is pure (`handover/merge.rs`) and unit-tested, including the two-writer refusal.

## 4. Handover

All handover runs through typed agent requests, answered by both agents with the same code:

| Request | Answer | Effect |
|---|---|---|
| `ExportAccountRecords` | `AccountRecordsExported { records }` | stamp and return every record and the lease |
| `ImportAccountRecords { records, lease: TakeLease \| FollowLease }` | `AccountRecordsImported { lease, written }` | merge newest-wins; take the lease, or record the sender's |
| `GetWriterLease` | `WriterLeaseState { lease }` | read only |

The in-page agent also runs in a store-only `standby` role: it holds the Web Lock and the
store, answers those three requests, and starts no network node.

**Browser to agent, when the installed agent appears** (`handOverToInstalledAgent`):
1. Export from the active in-page agent.
2. Import into the installed agent with `TakeLease`. It writes what is newer, then signs in each
   kept session with its resume credential and records it as an orphan.
3. Close the in-page agent (the worker ends, its Web Lock with it). Start it as `standby`.
4. The page claims its sessions on the installed agent (`ClaimSession`), as after a reload.

**Agent to browser, while the installed agent is active** (`mirrorInstalledAgent`): export
from the installed agent and import into the standby with `FollowLease`. `startMirroring`
(`transport/mirror-schedule.ts`) repeats it at an interval the caller sets, which must be shorter
than the lease TTL each mirror renews; one mirror runs at a time, each result goes to the
caller, and `stop()` ends it before the standby closes. The browser store then holds current account files, resume credentials and the
lease, so if the agent dies the browser continues from current credentials. A write made in
the agent between two mirrors is lost if the agent dies before the next one; the interval
bounds that loss.

**The agent dies.** Mirrors fail. Once the mirrored lease has expired, the page closes the
standby and starts the in-page agent as active: it takes the lease (generation + 1) and signs in
every kept session from the mirrored resume credentials. No password.

**After the last copy.** An agent that dies may have sent and received messages after the last
mirror. The browser's queues are then behind: their next ids are ones the peer has already
acknowledged, and the peer waits behind ids it has long retired. So as the in-page agent takes
the lease it leaves word of that in each account (kernel/handover/takeover.rs), and ILM settles
it at its next start (intersession-layer-messaging `src/settle.rs`): it numbers what it sends
anew from the clock, tells each peer the ids between are vacant, and goes on with each peer at
the first message that peer still repeats. A peer needs nothing new for this. Proof:
`e2e/chat-after-takeover.mjs`.

**The agent returns.** Hand over again: browser export, agent import. The browser's records
carry the newer lease generation, so they win over what the agent had on disk.

**Where each agent dials the server.** An account names its server by address; the two agents
dial differently, so the account also carries URLs (the SDK's server endpoint store, inside the
account file, so they move with it):
- The in-page agent registers and recovers at the WebSocket URL it dials (`ws://ip:port/` for
  an `ip:port`), so the installed agent dials the same URL after a handover.
- A server built with `with_web_endpoint` names the URL browsers reach it at in every connect
  SUCCESS, and the client keeps it. An account the installed agent made over TCP is then
  continued in a browser at that URL.
- A browser dials the registered URL, else the advertised one. An account with neither (made
  over TCP, at a server that names none) is refused with `NoWebEndpoint` (SDK code 554): the
  page sees it in `GetSessions.signed_out` with that reason, and the resume credential is kept.
  The installed agent dials as before: the registered URL, else TCP.

An in-page account registered before this (no URL) is refused the same way; the in-page agent
had not shipped, so no such account exists in the field.

**Files.** Received files and the objects held for peers do not travel with the account records;
they follow once the accounts have moved, by one request, `KeptFiles` (kernel/kept_files,
`moveKeptFiles` in `transport/kept-files.ts`).

- An account's record of what it received (its LocalDB, so it moves with the account) says which
  of the device's two agents has each file. An entry whose file the other agent has says so when
  it is opened (`HeldElsewhere`, "Start the agent to open it") and is never taken for another
  file of the same name.
- The move goes one way, from the browser to the installed agent. The browser takes over only
  when the installed agent has stopped, and a stopped agent can give nothing.
- For each file: the standby reads it out with its SHA-256, the installed agent stores it as a
  file just received (under a free name, "photo (1).png"), reads it back, compares, and records
  it as its own. Then one mirror brings that record to the standby, and only then does the
  standby remove its copy, and only if its digest is the one the agent read back. Cut short at
  any step, at least one good copy is left and the next move goes on from there.
- Of two objects a peer stored at one path, one with each agent, the one stored last stays.
- The standby answers List, Read and Remove and the installed agent Take, so neither can be
  asked for more than its half. An agent that takes files says so as it greets
  (`takes_kept_files`); from an older one the files stay in the browser, readable there when the
  browser has the account again.
- While the browser has the account, objects the installed agent holds for peers cannot be read
  by them.

## 5. Security

- Export, import and the lease are answered only on a connection whose handshake carried an
  Origin the agent's `OriginPolicy` admitted (kernel/control_origin.rs), and on the in-page
  agent's own port. A native client without an Origin is refused: it has no browser store to
  hand over to.
- The material is what each side already holds at rest: account files bound to the device key
  as the SDK binds them, resume credentials the in-page agent already keeps. The installed
  agent still writes no resume credential to disk; imported ones live in its memory.
- No handover path logs record contents, digests or credentials, only kinds, CIDs and
  generations.

## 6. Proof

- Unit: generation merge (newer, older, equal, two writers), lease take/renew/expiry/refusal,
  manifest stamping, export/import over the in-memory and filesystem backends, migration of a
  manifest-less install.
- E2E (`citadel-internal-service-wasm-agent/e2e/handover.mjs`), Chromium and WebKit, the
  in-page agent plus a native test agent on the harness's own ports: sign up in worker mode;
  start the agent, hand over, message; stop the agent, continue in the browser without a
  password; restart the agent, hand over, check the newest generation won.
- E2E, agent to browser (`e2e/handover-back.mjs`): the installed agent registers over TCP at a
  server that names its browser URL; the page mirrors into a standby; the agent stops; the
  browser signs in at the advertised URL with no password and messages. Against a server that
  names none, the browser refuses with `NoWebEndpoint` within the bound.
- E2E, files (`e2e/files-handover.mjs`): files of one name received on both sides of a stop, a
  large one, an empty one, and objects a peer stored on both sides; all with the agent after it
  returns, none left in the browser. Unit: the same round over two real stores, moves cut short
  at each step, a damaged copy (kernel/kept_files/tests).
- Negative controls: the lease check removed (a worker starts beside the agent's lease, which
  the e2e must catch), the merge preferring the older generation, the mirror removed (the
  browser cannot continue).

### Evidence (2026-12-04)

Native test agent on `127.0.0.1:25671`, sign-in server on `25661` (TCP) and `25662` (WebSocket),
page on `18761`; release wasm; Chromium and WebKit.

| Run | Chromium | WebKit |
|---|---|---|
| `handover.mjs` (browser to agent, steps 1-5) | pass | pass |
| `handover-back.mjs continues` (agent-made account continued in the browser) | pass | pass |
| `handover-back.mjs refused` (server names no URL: `no_web_endpoint` in `signed_out`, ~10 s after takeover) | pass | pass |

Negative controls, each failing where it must:

| Control | Fails at |
|---|---|
| Worker starts without claiming the lease (both writers) | step 3: "a second writer started beside the installed agent's lease" |
| Import takes the older generation | step 5: the agent kept its own copy of alice's account |
| No mirror (`handover-back.mjs continues no-mirror`) | the browser cannot sign alice in |
| Server names no browser URL, `continues` expected | the browser cannot sign alice in (typed refusal instead) |
| Before the fix: the in-page account recorded no URL | step 2: the installed agent dialled the WebSocket port over TCP ("deadline has elapsed") |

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
| window values (`PageValues`) | the agent's own record (CID 0), SDK layout | the same |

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
- Taking the lease sets a generation above both the one known and the clock in milliseconds, odd
  for the installed agent and even for the in-page one. Two agents that each take the lease without
  having heard of the other (a hand-over whose answer was lost) so never share a generation, and
  the later one wins. It is refused while another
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
- An import first stamps what the agent changed itself under the lease it holds, then writes each
  incoming record whose generation is newer than the local stamp, and keeps the local one
  otherwise. Newest wins.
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

**An agent that hangs and wakes** (a stopped process, a machine too busy to run it). A page leaves an
agent that stops answering, and the in-page agent goes on with the accounts from its copy, which
ends the agent's sessions at their servers. When the agent runs again, each server refuses the
resume of its link: it holds a session of this device, and the proof is of another one
(`UnknownEpoch` or `ProofInvalid`). The agent then leaves that account alone
(`kernel/reconnect/taken_over.rs`) until its page, which looks for it at least every minute, hands the
account over as above; the merge keeps what either had not sent. With no page within
`ReconnectPolicy::waits_for_a_page` (90 s) it signs in as after any drop, and a sign-in by the user
goes through at once.

Only the account that was refused waits. An agent no page ever handed over to waits for nobody, and
neither a sleep nor a server that restarted costs a wait: a server that holds no session answers
`NotHeld`, a tenant's object that was unloaded and loaded again too
(`deploy/tenant-worker/resume-after-restart.mjs`).

**The agent dies.** Mirrors fail, and the page's client looks for an agent again. A page that
has evidence of an installed agent on this machine does not take over by itself; it asks the
person (citadel-workspaces `installed-agent-evidence.ts`). The evidence is either of:
- the browser holds certificate hashes an installed agent announced (`loopback-wt/hash-store.ts`):
  every page that reached it over WebTransport;
- the browser's store names the installed agent as the last writer (its lease holder): every page
  that handed over or mirrored, over either transport.

The reason: an installed agent this page merely cannot reach (a stale hash, the browser's
local-network permission unanswered or refused, an agent that hung) is still signed in, and its own
reconnect takes each account back within a second, so a takeover in the browser cannot hold. The
page then shows the connection dialog's menu-bar-recovery state (`InstalledAgentUnreachableError`,
`installedAgentRecovery`): start the installed agent from the menu bar, or use the browser.

Only when the person chooses the browser (`recoverAgent.useBrowser`; remembered until the page reloads,
`personChoseTheBrowser`), or where there is no evidence at all, does the in-page agent start as
active. Once the mirrored lease has expired it takes the lease (a newer generation) and signs in
every kept session from the mirrored resume credentials. No password. A page that holds the
lease for the installed agent (`installedWriter`) releases it first.

The e2e drive this step directly (`window.e2e.takeOver()` after the lease lapses), as the
person's choice would; the decision itself is unit-tested, one row per case
(`installed-agent-evidence.test.ts`).

**The agent hangs.** Its socket stays open, so nothing says that it is gone. The leading tab counts
the ticks in which nothing arrives, asks the agent, and then dials it afresh: a busy agent still
completes a handshake. After two dials that nobody answers (25 to 30 seconds) it treats its socket as
lost, and goes on as when the agent quits (`installed-agent-silence.ts`). When the agent wakes, the
page finds it within a minute while the tab is in front and hands the accounts back. Should it stop
answering in the middle of that, the browser goes on and tries again a minute later; an agent that
refused is not asked again by that page.

**After the last copy.** An agent that dies may have sent and received messages after the last
mirror. The other agent's queues are then behind: their next ids are ones the peer has already
acknowledged, and the peer waits behind ids it has long retired. So an agent whose store may be
behind leaves word of that in each account (kernel/handover/takeover.rs), and ILM settles it at
its next start (intersession-layer-messaging `src/settle.rs`): it numbers what it sends anew from
the clock, tells each peer the ids between are vacant, and goes on with each peer at the first
message that peer still repeats. A peer needs nothing new for this. An agent leaves that word
- when it starts and its manifest names a lease that is not its own unexpired one, or cannot be
  read: the other agent may have worked meanwhile (`side::was_away`);
- when it takes the lease and records from the other one, after the records and before the lease;
- when the in-page agent gives its accounts away, in its own store: it may be opened again before
  the first mirror reaches it.

A wrong guess costs nothing but a renumbering. Renumbering is itself a stored plan, written before
the first row moves and finished at the next start (`src/renumber.rs`), so a stop at any write
leaves neither a gap, a double nor another order.

**Messages not sent yet** are kept on both sides. An account record replaces the whole account, its
queues included, so an import puts back the rows only the importing agent had, after those that
came (kernel/handover/unsent.rs). They are set aside before the record is taken, so an agent stopped
midway still has them when the hand-over is made again. A standby does not: its rows are copies.
The frames that wait for a window (`agent:window_inbox:*`, conversations/window_inbox.rs) are kept
the same way (kernel/handover/inbox_kept.rs): the ones the record lacks go back beside its own, under
numbers its index has not used, in arrival order and within the inbox's limits. One the other agent
already handed to a window is handed again; nothing in the record tells it from one it never had.

**The giver stops.** Once an agent gave its accounts away it stops their queues before it answers,
so nothing is taken in or acknowledged by a store that has already been copied
(kernel/handover/hosting.rs).

**The agent returns.** Where the page is open, it hands over again: browser export, agent import.
The browser's records carry the newer lease generation, so they win over what the agent had.

**Coming back.** A page may also open on an installed agent that is already running, in a browser
whose own agent worked on the accounts last: the agent was away, the browser took over, and the
page was closed or reloaded. Before such a page sends anything it starts the standby over the
browser's store and asks who had the lease last (`bringAccountsBack`):
- nobody: the browser's agent never had an account, and the standby is closed;
- the installed agent: the browser has only its copies, and mirroring goes on;
- the browser's agent: export from the standby, import with `TakeLease`, then mirror at once.

Where the installed agent does not take them, the page says so and runs the in-page agent, which
still has all of it. Where the browser's store cannot be read, nothing is sent and the page tries
again; where another tab has it, this one follows that tab. After a second attempt in a row
that could not read it, the page offers to go on with the installed agent, which has just answered,
and says what that may cost (`goOnWithoutTheBrowsers`): that agent takes a lease above the
browser's and goes past the message numbers the browser may have used. The browser's store is left
as it is, and nothing is copied to it. The tab keeps the choice over a page load, until the store
opens again. A later page that can read it gives back what it has: a
record the installed agent changed since stays, one it left alone is taken.

A repeated hand-back (the page closed before the first mirror) carries the generations the installed agent already has, and leaves alone
what that agent changed since; only a kept session, which the installed agent has in memory alone,
is written again after it restarted.

To an agent that restarted, a page gives the kept sessions alone (`only_kept_sessions`), and its
standby compares only those with their stamps: every other record is that agent's own, on its disk.

A browser that never ran its own agent has no standby, and one that has another account under the
same number keeps the agent's account and its session out of its store. So the page also keeps the
sessions it signed in itself: after each sign-in it asks the installed agent for those alone, which
lends the ones of the accounts shown on that connection, takes and renews no lease and moves nothing
(`lend_kept_sessions`). They are sealed in the browser under a key that cannot be read out
(`page-sessions.ts`, `sealed-secret.ts`), and given back, without a lease, to an agent that no longer
holds them. The rules are the same: one is taken only for an account that is here and where it did
not end here, the agent signs in with its own account record, and the server judges the credential.

A session that is taken is stamped as the record it came in until its sign-in completes, so an agent
that restarts again before it lent another copy takes it again, also from a page of an older version,
which is lent none. What tells a session a restart lost from one that ended is therefore written down
as it ends: `Disconnect` and `DisconnectOrphan` stamp it as removed before the server is told and
before they answer (`save_sign_out`), unless the account has signed in again meanwhile. If that
cannot be written, the session has ended all the same and the answer is a failure that says so. A
removed or deregistered account is not here, and no session is taken for one that is not. A
reconnect that gave up is tried at most once more after a restart, and the server judges it.

**Two versions over one store.** The manifest names only the records version 0.15.39 names: that
version refuses a manifest with any other name. File keys are only ever added, so they need no
stamp. A held session's token hashes are in `sessions/<cid>.held`, beside a `sessions/<cid>.session`
that version reads; hashes beside a session that was written again are not its own, and it is not
held.

A browser on the same computer that held the accounts and was not opened since has an older
generation, so what it gives back is not written. If its agent worked again in between without the
installed one, the records of the later lease win whole.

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

**What a window keeps beside the accounts.** The page keeps some things in the agent's own
record (CID 0), readable before anyone signs in: the saved-account list the first screen offers
("Welcome back"), the contact requests in flight, the passkey records the sign-in form looks up.
The SDK lists no CID 0 account, so the accounts never carried them, and the agent the page was not
on showed none of them. They move as one record, `PageValues` (kernel/handover/page_values.rs),
whole and newest-wins like the others, both ways. Not in it: what only the agent writes (`agent:`,
`app:`, `received:` keys) and the conversation records, which move by `KeptMessages`.

An agent or page from before it cannot read the kind, and would refuse the whole set over it. So
an export includes it only when asked (`with_page_values`, absent from an older page), and the page
leaves it out of an import into an installed agent whose greeting does not say `takes_page_values`;
those values then stay in the browser. Proof: `standby_page_values_tests.rs` (over real stores),
`typescript-client handover-page-values.test.ts`.

**Not carried: why an account was signed out.** When a server refuses a session (or a resume
credential expires), the agent that saw it records the reason (kernel/reconnect/signed_out.rs) and
`GetSessions.signed_out` reports it, so the page can say "signed out by the server". That store is
in memory, and only the outcome travels: the kept session's removal. After a switch, the other
agent lists the account as not signed in, with no reason. Carrying it needs the entry persisted
(the standby has no kernel to hold it in memory), a record kind with its own capability flag, and
a rule for clearing it on the other side when the account signs in again.

**Accounts deleted meanwhile.** The installed agent takes no account's removal from a browser's
records. An account the server deleted while the browser had it is told by a note of its own
(`AccountRecords.removed`), signed with the account's signing key under a label used for nothing
else.

- The browser's agent signs it before it asks the server, keeps it once the server has confirmed
  the deletion (kernel/requests/deregister.rs, kernel/handover/removals.rs), and gives it with
  every export. A deletion that is refused or not answered leaves no note.
- The installed agent looks at the notes before it takes any record
  (kernel/requests/handover_removed.rs). One whose signature does not hold, or that is older than
  90 days or ahead of the clock, is passed over. One signed by the key of the account it holds
  removes that account as `RemoveLocalAccount` does, unless it is signed in or signing in there.
  An account under that number with another key stays.
- It says with the next copy which notes it needs no more (`AccountRecords.settled`), and the
  browser forgets those. Any other is given again at the next handover, for 90 days.
- Removing an account takes its preferences out of the page values too. They keep the generation
  they had, so the browser's newer list of accounts is taken and the deleted card goes; a change a
  window made here since is kept (kernel/handover/side_removed.rs).
- It remembers the number and key of each account it removed this way. An older copy in another
  browser is not taken, nor are its file keys (kernel/handover/removed_copies.rs), also when
  another account has the number since, and a conversation is taken for that number only from a
  page that has shown the account. A browser takes neither back while it has the note.
- Proof: `a_removal_made_while_the_agent_was_off.rs`, `a_deletion_in_the_browser_is_noted.rs`,
  `typescript-client handover-notes.test.ts`.

**Another account under the same number.** An account's number is made of its user name, so two
workspaces' accounts of one name have one number, and an account that began in the browser has a
signing key of its own. A device can come to have two such versions, one with each agent.

- Neither agent takes the other's (kernel/handover/other_accounts.rs). Its records are taken out
  before the rest is weighed, so every other account goes over as if it had not been there. The
  two are of one account where they hold the same key and lead to the same server. Where neither
  names its server, another key makes it another account.
- One change of key a browser does follow: from a key it had from the installed agent, at the same
  server. A key in the browser that does not read is not one it had from there.
- An installed agent whose record has no key yet, from before accounts had them, takes the one the
  browser drew, from a page that shows a secret of the account (recognised.rs
  `gave_one_without_a_key`). A key that does not read, or is remembered, is not "no key".
- A record with the same key and another server or sign-in setting stays as it is too.
- What the browser's version still has to send goes out only from the browser. The answer to each
  copy says how many messages that is (`AccountRecordsImported.unsent_apart`), and the page says so
  until it is loaded again (`UnsentApartNotice.tsx`). A page that never signed in to the agent's
  version gets no copy of it, so the agent names the numbers whose key was another than the one
  the page signed with (`AccountRecords.another`).
- Objects held for peers name the peer and not the account they are held in, so they stay in a
  browser that has such an account: its agent does not list them, and the installed one does not
  take them from its page.
- The installed agent remembers which numbers another account came under (marks.rs), and takes
  what was said in one only from a page that shows the key. A version with the same key as the one
  here ends that; a connection that gave another keeps being answered so.
- When the installed agent's version is removed, the browser's goes with it only where its key is
  one it had from that agent.
- Proof: `an_account_that_differs_is_left_out_alone.rs`, `other_accounts_tests.rs`,
  `other_accounts_unseen_tests.rs`, `no_key_here_tests.rs`, `same_account_tests.rs`,
  `standby_held_tests.rs`, `marks_tests.rs`, `what_was_said_in_another_account_stays_out.rs`.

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

**Conversations.** Each agent keeps what was said while it had the account, in its own store,
and the account records do not carry that. Once the accounts are with the installed agent the
browser's conversations follow, by one request, `KeptMessages` (kernel/kept_messages,
`moveKeptMessages` in `transport/kept-messages.ts`).

- For each conversation: the standby reads out its stored records, about 1 MiB at a time; the
  installed agent gathers them, checks their digest, merges them into its own
  (kernel/conversations/merge.rs), stores the result in one write and reads it back. Then one
  mirror, and only then does the standby remove its copy, if that is still what was taken. Cut
  short at any step, the next move starts the conversation over, and merging it twice changes
  nothing. With nothing new the move is one empty list.
- A message is one by its id. Of two copies the one further along wins in each respect: delivery,
  the last edit, each person's reaction, a file's transfer. Messages are in the order of their
  time, then their number, then their id.
- What was deleted or cleared at either agent is gone from both. Beside its messages a
  conversation keeps the ids of those deleted and when it was last cleared
  (kernel/conversations/changes.rs); a copy *stored* by then is cleared, so one that was sent
  before a clear and arrived after it stays.
- An edit, a deletion, a reaction or a receipt that comes for a message the other agent has is
  kept there too, and applied when the two are brought together, by the rules it would have met.
- The browser cannot read the installed agent's store. That agent therefore notes, in the
  account's own values, which peers it has conversations with (kernel/conversations/
  history_note.rs), and the mirror brings the note. When the browser takes over, each page of
  such a conversation says that earlier messages are with the installed agent (`earlier`), and
  the list names those it has nothing of itself (`with_installed_agent`). An agent from before
  the note leaves none, and then the page says they may be.
- An agent that takes conversations says so as it greets (`takes_kept_messages`). With an older
  one they stay in the browser, untouched, until it is updated.
- Nothing of this passes a server: the page carries the records between its own worker and the
  agent on loopback, behind the same Origin check as the accounts.

## 5. Security

- Export, import and the lease are answered only on a connection whose handshake carried an
  Origin the agent's `OriginPolicy` admitted (kernel/control_origin.rs), and on the in-page
  agent's own port. A native client without an Origin is refused: it has no browser store to
  hand over to.
- A page is lent the accounts it has shown on that connection: by a signature with the account's
  key, by a join token, or by a sign-in with a secret it gave (kernel/account_proof). What is of
  every account at once (`Identity`, `PageValues`, `RevfsVault`) goes with all of them shown.
- An agent that does not know which user connects (no lookup on its system, or
  `--connection-owner any-user`) lends by the same rule and asks for more: `Identity` goes to a
  page that opened the identity with its passphrase on that connection, and `PageValues` and
  `RevfsVault` stay here while the agent holds no account (kernel/handover/reach.rs).
- The material is what each side already holds at rest: account files bound to the device key
  as the SDK binds them, resume credentials the in-page agent already keeps. The installed
  agent still writes no resume credential to disk; imported ones live in its memory. A page seals
  the ones it keeps for that agent, and lets each go when its account signs out.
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
- The three above again with the page reaching the installed agent over WebTransport alone
  (`E2E_INSTALLED_TRANSPORT=webtransport`, ci.sh `*-wt-*`): the agent serves no WebSocket, and
  the page pins it by its menu-bar link and then the hashes it announces (e2e/page-installed.js),
  in Chromium and WebKit.
- E2E, files (`e2e/files-handover.mjs`): files of one name received on both sides of a stop, a
  large one, an empty one, and objects a peer stored on both sides; all with the agent after it
  returns, none left in the browser. Unit: the same round over two real stores, moves cut short
  at each step, a damaged copy (kernel/kept_files/tests).
- Chat across agents, Chromium and WebKit: `e2e/chat-after-takeover.mjs` (the installed agent dies
  after messages the browser never saw) and `e2e/chat-after-return.mjs short|long` (to the browser's
  agent and back through a newly opened page; every message once and in order on both sides).
- Native: `tests/accounts_come_back_to_the_installed_agent.rs`,
  `tests/a_takeover_leaves_word_in_each_account.rs`; ILM:
  `tests/numbering_anew_survives_a_stop_at_any_write.rs`, `tests/an_agent_that_comes_back_goes_on.rs`,
  `tests/a_message_queued_during_a_move_goes_after_it.rs`.
- E2E, conversations (`e2e/history-handover.mjs`): messages on both sides of a stop, two of them
  after the browser's last copy, with an edit,
  a reaction and a deletion in the browser for messages the stopped agent had; one conversation
  after the move, the same after the agent restarts, said to be with the agent when it stops
  again; cleared in the browser, then gone from the agent; gone from its disk with the account.
  Unit: the merge's rules (kernel/conversations/merge_tests.rs), moves cut short at each step.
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

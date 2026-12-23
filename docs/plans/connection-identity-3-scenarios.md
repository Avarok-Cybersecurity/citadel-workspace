# Connection identity, part 3: scenarios, tests and the gate

Part of [connection-identity.md](./connection-identity.md). Rules (`A1`, `P3`, …) are defined in
part 2.

## Scenarios and what must happen

### 1. Two windows on one session (installed PWA + a browser tab)

Both are attached to the session through the same agent, on two localhost connections; they share
no BroadcastChannel.

- An incoming call rings in both. The window where the person answers opens media with
  `take_over: true` and sends `CallAccept { window }`; the caller binds to that `window` (P2).
- The other window is told `answered_elsewhere` by the caller and stands down. If it had already
  opened media, the agent tells it `MediaSessionClosed { MovedToAnotherWindow }` (A3).
- A frame sent by the window that does not own the session is refused as
  `OwnedByAnotherWindow`, counted, and not retried by reopening.
- Closing the owning window mid-call: its connection is gone, so the other window's next open
  installs with no flag. The call continues there only if the person takes it; nothing moves a
  call to a window on its own.

### 2. One laptop, one tab on the installed agent and one tab on the in-page agent

**Different accounts.** Two agents, two sessions, two CIDs; nothing is shared but the tab bus.
A call between the two tabs is an ordinary call between two agents. The tab bus must not carry
one tab's frames to the other's agent: P5 (the leader forwards only for a CID the sender holds)
and the per-tab `agentMode`.

**Same account.** The server sees two devices of one CID. Each agent has its own session,
`agent_instance` (A6) and peer connections. An incoming call rings in both; scenario 1's rules
apply through P2 alone, because the two windows are attached to different agents and A3 cannot
see across them. A peer connected to both devices holds two peer connections to the same CID:
that is S4 on the server relay, and on the peer's agent it needs `peers` keyed by
`(peer CID, device)`, which this plan does not change. Until it is, the peer's agent keeps one
entry per CID and `peer.instance` names the newer connection; P2 keeps the call on the device
that answered, and P4 detects the case where the caller's media went to the other.

### 3. A phone and a laptop on the same account

The same as "same account" above without the shared tab bus: two devices, two agents. P2 is the
only stand-down path, and it is carried by the peer.

### 4. The agent restarts or updates mid-call

The localhost connection drops; the page reconnects and is greeted by another `agent_instance`
(A6). Every binding is void. The peer connections were the old agent's and are gone; the session
is brought back by the reconnect path, the peer is dialled again, and the call reopens media with
`take_over: true`. The far end sees its channel end, then a new connection with a new ticket: its
`peer.instance` changes, its open takes the new connection's offer (A1), and P4 confirms both
ends agree. Expected: sound returns without either person acting, or the call ends with a stated
reason inside the reopen bound.

### 5. A peer is dialled again, or both dial at once

- **Re-dial.** The old connection's offer is superseded when the new connection arrives and is
  dropped there (A1). The next open can only take the new connection's channel.
- **Re-dial under a live call.** The call keeps its channel while it carries sound. When that
  channel ends, the session's binding names a connection that is no longer `peer.instance`; the
  page's reopen installs a session on the new connection and both ends report the new binding.
- **Crossed dial.** The protocol keeps one connection. If the two agents briefly name different
  tickets, P4 sees it within two heartbeats and both reopen.

### 6. The route changes during a call (direct, TURN, peer relay, server relay)

A route change stays inside one peer connection: the ticket and the keys do not change.
`swap_route` moves the route and ends the left route's channel; the protocol restores a channel
on the new route; the agent hands it to the live session through `rebind_transport` (A4), which
keeps the binding. Nothing above the agent changes, and the page is told the new route kind only.
A fragment that arrives late on the old route is decrypted and delivered into the new channel
(part 1, hop 9); it is in sequence for the same call, so it is harmless. A move onto the server
relay ends media today (`path_gate.rs`), and the call says so.

### 7. The server relay with two sessions of one account

Covered by S4. Today a second device's accepted dial repoints the first device's route; the
first connection's relayed packets reach a device that cannot read them. Expected after S4: each
`(peer CID, device)` has its own route, and a forge that would repoint a live route carrying
another ticket is refused.

### 8. The leader tab goes away mid-call

A follower becomes leader, opens its own socket and claims the session: a new window Uuid. The
session's owner connection is gone, so the new leader's open installs (A3) and returns a new
generation (A5). Each tab with a call on that CID reopens with its own `request_id` and admits
frames only on its own answer (P3). Frames relayed with the old epoch are refused (P5).

## Tests

One test per rule, each with a negative control: the same test with the check removed, or the
wrong id injected, must fail. A control is recorded in the test itself (a second case that feeds
the wrong id and asserts the refusal), not only run once by hand.

| Rule | Level | Test | Wrong id injected |
|---|---|---|---|
| A1 | agent unit | `kernel/media/tagged_offer_tests.rs`, `kernel/media/udp_state_tests.rs` | a delivered, LIVE channel tagged with a replaced connection; the same offers asked for by the replaced connection take its channel |
| A2 | agent unit + integration | `kernel/media/binding.rs`; `tests/a_call_belongs_to_one_window.rs` (both ends of one call name the same connection) | a session bound to a connection that is no longer current |
| A3 | agent unit + integration | `requests/media/ownership_tests.rs`; `tests/a_call_belongs_to_one_window.rs` | open and send from a second live window, with and without `take_over`; send from the window the call was taken from |
| A4 | CI gate | `scripts/check-media-selects-by-id.mjs` | a second caller of `rebind_transport`, planted by the gate itself on every run |
| P1 | vitest | a signal for another account is not acted on | a signal whose recipient is another CID; a heartbeat from a non-participant |
| P2 | vitest | one window answers | a second `CallAccept` naming another window |
| P3 | vitest | only its own open admits a peer | a `MediaSessionOpened` for the same CID answering another tab's request |
| P4 | vitest | both ends name one connection | a heartbeat naming another `peer_connection` |
| P5 | vitest | a relayed frame is from a holder | a frame for a session the registry has the sender not holding |

Agent paths are under `citadel-internal-service/citadel-internal-service/` (`src/` for the first
two columns' `kernel/` and `requests/` entries). The page tests are named for what they prove and
land with the page rules.

Each agent rule was also broken by hand once, to see its tests fail: without the
"only this connection's offers" step in `first_usable_of`, three tagged-offer tests fail; with
`on_open` moving a session to any window that asks, the second-window test fails.

### The scenario matrix

Run without Docker where the scenario allows it.

| Scenario | Harness | Feasible without the stack |
|---|---|---|
| 1 two windows, one session | two browser contexts on one in-page agent is not possible (an in-page agent serves its own page); needs an installed agent | **No.** Needs a real agent process on a port other than the person's own, which the integration stack provides. Covered at the agent by A3's unit tests and at the page by P2 and P3. |
| 2, 3 two agents, one account | two pages, each with an in-page agent, signed in to one account against the e2e server (`citadel-internal-service-wasm-agent/e2e`) | Yes for call control (P2). Media between in-page agents needs a datagram path the e2e server does not relay; see below. |
| 4 agent restart | reload a page with an in-page agent mid-call (`the-in-page-agent-brings-its-session-back.spec.ts` is the model) | Yes for the binding being voided and reopened; sound needs the stack. |
| 5 re-dial, crossed dial | agent integration tests (`tests/media_open.rs` model) and the SDK's crossed-dial tests | Yes, in `cargo test`. |
| 6 route change | the NAT lab (`citadel-protocol/nat_lab`, Docker) and `a_call_survives_a_lost_direct_path.rs` | The agent test yes; the NAT lab is Docker by construction. |
| 7 server relay, two devices | SDK test with two devices of one CID connected to one peer | Yes, in `cargo test`; belongs to S4's owner. |
| 8 leader failover | `call-from-a-follower-tab.spec.ts` on the stack; vitest for P3 and P5 | Vitest yes; the spec needs the stack. |

Every Playwright spec that uses an in-page agent refuses the installed agent's addresses
(`127.0.0.1:12345`, `local.avarok.net`) before the page loads, so a developer's own agent is
never reached.

**What two in-page agents cannot do without the stack.** A browser has no raw UDP; an in-page
agent's datagram channel is WebRTC, whose candidates come through TURN or a host candidate. Two
pages in one Playwright browser can form a host-candidate pair, so media between them is possible
in principle; what is missing is a media fixture (a fake microphone and a frame counter) wired
for in-page agents, which the existing call specs have only for the installed agent.

## Checks by hand, for what the stack cannot be asked

Run on the live site once both ends have the agent release that carries A1 to A4 and a page
that carries P1 to P5. "Diagnostics" is Copy call diagnostics in the call's health dialog.

**Scenario 1, two windows on one session.** One person, the installed app's window and a
browser tab, both on the same account through the installed agent; a second person calls.

1. Both windows ring. Answer in the app window. Expected: the call connects there with sound
   both ways; the tab stops ringing within a second and says the call was answered in another
   window. The caller sees one participant.
2. During the call, open the tab's console and confirm nothing is being sent: its diagnostics
   show no media session. In the app window, diagnostics show `media session: connection …,
   generation N` and, under "Not for this call", nothing about another window.
3. Hang up. Call again and answer in the tab this time. Expected: the mirror image.
4. Answer in both windows as near to at once as two hands allow. Expected: exactly one window
   keeps the call, with sound both ways; the other says it was answered or continues in another
   window. Neither is left showing a call with no sound.

**Scenarios 2 and 3, two agents on one account** (a tab on the installed agent and a tab on the
in-page agent; or a phone and a laptop). Have a contact call the account.

1. Whichever device rings, answer on one. Expected: sound both ways on that device; any other
   window that rang stands down.
2. Compare the two people's diagnostics: the `connection …` tail is the same on both ends.

**Scenario 4, the agent restarts.** Mid-call, quit and reopen the installed agent on one side.
Expected: within about fifteen seconds sound returns with nobody acting, or the call ends with a
sentence saying why. Afterwards both diagnostics show a new `connection …` tail, the same on
both ends, and a higher generation on the restarted side.

**Scenario 5, a re-dial.** Mid-call, switch one side's network (Wi-Fi to a phone hotspot).
Expected: as scenario 4. A call placed straight after a network switch has sound both ways on
the first try; this is the failure the rules began with.

**Scenario 6, a route change.** As scenario 5 but with a VPN switched on, which forces the relay.
Expected: sound continues or returns; the `connection …` tail does NOT change (a route change
stays inside one connection); the network path shown changes kind.

**Scenario 8, the leader tab closes.** Two tabs of one browser on one account, the call in the
second-opened tab. Close the first tab mid-call. Expected: sound returns within a few seconds;
diagnostics then say this tab holds the agent connection, with a higher generation.

In every case, a line under "Not for this call" other than "nothing" is worth sending with the
report: it names what arrived that was not this call's.

## The gate

`scripts/check-media-selects-by-id.mjs`, run in CI next to the session-removal gate. It fails when
media or call code chooses a channel, a session or a connection from a set without naming it.

| It refuses | Where | Why |
|---|---|---|
| `select_all(` | `kernel/media`, `kernel/requests/media`, outside `media/tagged_offer.rs` | the race over a mixed set (A1) |
| `Vec<OneshotReceiver<UdpChannel` | anywhere in the kernel | an offer with no connection cannot be stored (A1) |
| `MediaSessionOpened {` | anywhere but `requests/media/mod.rs` | an answer is built by `opened()`, which takes the binding (A2) |
| a session `owner` compared with `==` or `!=` | media code outside `ownership.rs` and `moved.rs` | one function decides ownership (A3) |
| `.rebind_transport(` | anywhere but `kernel/mod.rs` (`offer_restored_udp`) | one function moves a live call's channel (A4) |

The page's half (a `MediaSessionOpened` read for admission outside the tab's own open) is added
with the page rules.

It reads the files it guards and fails if a permitted site no longer does the thing it is
permitted to, so a rename cannot leave it checking nothing. On every run it first plants each
rule's violation in memory and requires the rule to report it, and requires the same line in a
comment not to be reported: a rule that cannot see its own violation fails the gate.

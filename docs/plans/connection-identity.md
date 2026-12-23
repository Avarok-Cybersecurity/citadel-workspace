# Connection identity along the call path

A call crosses eleven hops between one person's microphone and the other's speaker. At each hop
something decides "which connection is this for". This plan lists every identity that exists on
that path, says where each is carried, inferred or missing, and sets the rule each hop must
enforce so that a second window, a second agent, a second connection or a second relay cannot
cross two calls.

| Part | File |
|---|---|
| 1. The map: every hop, what it carries, how a mismatch is seen today | [connection-identity-1-hops.md](./connection-identity-1-hops.md) |
| 2. The invariants and how each is enforced | [connection-identity-2-invariants.md](./connection-identity-2-invariants.md) |
| 3. Scenarios, the test matrix and the CI gate | [connection-identity-3-scenarios.md](./connection-identity-3-scenarios.md) |

## Why

Two failures in the field had the same shape: two things with the same name, and code that took
whichever it found first.

1. **Both ends sent sound and neither received any.** A peer was dialled again. The agent held
   two offers of a UDP channel for that peer, one from the connection that had ended and one
   from the connection that replaced it, in a list with nothing to tell them apart. The open took
   the first to deliver. Each end sat on a different channel.
2. **A call failed in one window and worked in another window of the same session.** A media
   session is keyed by `(cid, peer_cid)` and owned by one localhost connection. A second window's
   frames were refused as belonging to another connection, and inbound frames went to the window
   that was not showing the call.

## The identities

| Identity | Type today | Scope | Made by | Same value at both ends |
|---|---|---|---|---|
| **Account / session CID** | `u64` / `bigint` | permanent per account | server, at registration | yes |
| **Device** | `DeviceId` | one sign-in of an account (a phone and a laptop share a CID and differ here) | agent, at sign-in | yes (server keys sessions by `(cid, device)`) |
| **Peer CID** | `u64` / `bigint` | the other account | — | yes |
| **Peer connection** | `Ticket` (`u128`), `p2p_connection_id` | one key exchange between two CIDs; a re-dial makes another | dialler, at Stage0 | **yes**: the only per-connection value both ends share |
| **Route** | `route_id: u64` + `P2pPath` kind | one transport under a peer connection (direct, TURN, peer relay, server relay) | each end, a local counter | no |
| **UDP channel** | none: object identity | one datagram channel on one route | protocol, per route | no |
| **Media session** | `(cid, peer_cid)` + `media_generation: u64` | one open of media with a peer, in one agent | agent | no |
| **Call** | `call_id: string` | one call, all participants | caller's page | yes |
| **Window** | `Uuid` (`ServiceConnectionAccepted.request_id`) | one localhost connection to an agent | agent | no |
| **Tab** | instance id + document nonce + leadership epoch | one page in one browser profile | page | no |
| **Agent instance** | none | one running agent (installed, or in a page) | — | no |

Three facts about this table decide most of what follows.

- **The peer connection id is the only connection-scoped value both ends agree on.** Anything two
  agents must agree on ("are we on the same channel?") has to be stated in terms of it.
- **A UDP channel and an agent instance have no identity at all.** Neither can be named in a
  message, a log line or a check.
- **Four different things are called "connection"**: the account's link to the server, a peer
  connection, a localhost connection (window) and a browser tab's link to its leader. The code
  already gives the first three different Rust types; the page has them all as `bigint` or
  `string`.

## The path

```mermaid
flowchart TB
  subgraph PA["Page A (one tab, one call)"]
    UI["1 Call UI + CallManager<br/>call_id, selfCid, peerCid"]
    TR["2 Call transport<br/>MediaOpen / MediaSend"]
    BC["3 Tab bus (BroadcastChannel)<br/>instance id, epoch"]
    WC["4 WASM client<br/>one global sink"]
  end
  subgraph AA["Agent A (installed, or in the page)"]
    WS["5 Localhost connection<br/>window Uuid"]
    MS["6 Media session<br/>(cid, peer) + owner + generation"]
    PC["7 Peer connection entry<br/>instance = Ticket, UdpState"]
  end
  subgraph PR["Protocol"]
    VC["8 Virtual connection<br/>p2p_connection_id"]
    RT["9 Route + UDP channel<br/>route_id, path kind"]
    RL["10 Relay (TURN / peer / server)<br/>allocation / tunnel id / (cid, device)"]
  end
  FAR["11 Far agent and far page<br/>the same hops, mirrored"]
  UI --> TR --> BC --> WC --> WS --> MS --> PC --> VC --> RT --> RL --> FAR
  UI -. "reliable call control (P2PCommand CallSignal) rides the peer channel, not UDP" .-> VC
```

Hop 3 exists only for a follower tab. Hops 4 and 5 are a function call inside the page when the
agent runs in the page. Hop 10 is absent on a direct route.

## Gaps, ranked by risk

Risk is likelihood in ordinary use times what the person sees. Detail and line references are in
part 1; the rule that closes each is in part 2.

| # | Gap | Seen as | Rule |
|---|---|---|---|
| 1 | UDP offers are anonymous. An open chooses among offers of every connection the peer ever had; `ended()` filters the dead ones after the fact. | both ends send, neither receives | A1 |
| 2 | Nothing tells the two agents apart when they sit on different channels. No value crosses the wire that both could compare. | silent one-way or no-way call | A2, P4 |
| 3 | A media session has one owner and an open from another window silently takes it. The loser is told nothing, its frames are refused with free text. | a call that works in one window and not another | A3 |
| 4 | Two windows of one account that share no BroadcastChannel (PWA + tab, phone + laptop) both ring and can both answer one `call_id`; the caller cannot tell the answers apart. | two windows fighting over one call | P2 |
| 5 | A media fragment names no call and no channel generation. Within one peer connection successive calls and successive channels share keys, and every sender starts at sequence 0. | a burst of the last call's sound at the start of the next | A5, S3 |
| 6 | The page admits a peer's frames on any `MediaSessionOpened` for its CID, not the answer to its own request. | a tab renders another tab's call | P3 |
| 7 | The call manager never sees who a control message was addressed to; it trusts an ambient "current CID" polled every 2 s. | a signal acted on by the wrong account's tab during a switch | P1 |
| 8 | The leader sends any follower's frame for any `(cid, peer)` with no check that the follower holds that CID. | frames injected into another tab's call | P5 |
| 9 | Moving between the installed agent and the in-page agent closes the socket under a live call, and the call does not know which agent it is on. | call drops on agent install, update or fallback | P6, A6 |
| 10 | The UDP loader binds a channel to whatever connection is current for the peer CID when it runs, not the connection its route was built for. | a late loader takes the new connection's slot | S1, S2 |
| 11 | The server keeps one relay route per peer CID. A second device's accepted dial overwrites the route of the first. | relayed traffic to a phone goes to the laptop and is dropped | S4 |
| 12 | Diagnostics name none of: call id, peer connection id, owning window, agent, route id. | a mix-up reads as packet loss | P7, A7 |

## Who builds what

| Area | Owner | Rules |
|---|---|---|
| Agent media (`kernel/media`, `requests/media`, wire types) | this plan's branch, based on the 0.15.35 release branch | A1–A7 |
| Page (`lib/call`, `components/call`, `lib/multi-instance`) | this plan's branch, to master | P1–P7 |
| Protocol (`citadel-protocol`, routes, relay) | the route-swap owner; one swap function stays the only way a route changes | S1–S5 |
| Agent fallback and hand-back | the fallback lane | P6 |

Wire changes are additive and optional (`#[serde(default)]`), so an older page keeps working with
a newer agent and the reverse. Each rule says what an end does when the other end is older.

# Volunteer Mode: peer relaying through a mutual contact (A → B → C)

Status: design 2026-12-16; VR1 (pure cores), VR2 (data plane) and VR3 (control plane and its session hookup) built on `feat/volunteer-relay`; VR4's decision cores built, wired to a live route with the VR2 data-plane step.
Evidence is from `origin/master` at `d960ea8bc` (the SDK, agent and UI are folded into the parent repo there). Paths are relative to the repo root.
Builds on `DESIGN.md` in this directory (the live topology graph, the rank formula, `PathSwitchConfig` hysteresis and relay-first calls) and on the owner's decisions of 2026-12-16 (memory `network-topology-decisions-2026-12-16`).

**The owner's request.** A has a direct path to B. B has a direct path to C. A has none to C. A can reach C two ways: A → server or TURN → C, or A → B → C. A node can opt in on `NodeBuilder` to be a voluntary relayer. The volunteer sees events when a tunnel through it opens or closes. The UI offers "Volunteer Mode", shown with a green eco heart. The aim is to use the cloud only as much as needed. Our own VPS relays rank above Cloudflare TURN unless they are slower.

---

## 0. What exists today (grounding)

| Piece | Where | State |
|---|---|---|
| `PathKind::PeerRelay` | `citadel-protocol/citadel_types/src/proto/path_policy.rs:19-30`. The doc comment at `:22-24` reads "the peers' own end-to-end QUIC connection forwarded by a third member that holds direct paths to both. Not yet executed: no forwarder is ever planned." | Declared, never executed |
| Feasibility | `path_plan.rs:84-91` `PairFeasibility { direct, forwarder: Option<u64> }`; `effective_plan` keeps PeerRelay only when `forwarder.is_some()` (`:102-107`, `:122-124`); `EffectivePlan.forwarder` (`:59-64`) | The server always passes `forwarder: None` (`citadel_proto/src/proto/peer/kex_path.rs:68-73`) |
| Execution | Legacy `p2p_plan.rs:107-133`, which drops PeerRelay at `:126`; managed `citadel_link/src/plan.rs:177-195`, which drops it at `:195` | Filtered out in both |
| Refusal | `kex_path.rs:32-46`: a `RelayOnly` user refuses Direct **and PeerRelay** ("whose forwarder learns both") through `PathRestrictions::denying` (`path_plan.rs:22-31`) | Exists and is correct |
| Policy | Tenant `deploy/tenant-worker/control/path-policy.mjs:11`, `:36-48`: every kind, PeerRelay included, is `enabled: true`. The SDK test policy uses the owner's order Direct, PeerRelay, Turn, ServerRelay (`citadel_sdk/src/test_common.rs:82-97`) | **Already enabled in production**, and harmless only because nothing is ever feasible. Turning on feasibility activates PeerRelay at once, so it must be gated by version and by setting (§2.8). |
| Closest analogue: TURN | `turn_p2p.rs:1-25`: roles fixed by CID, signalling over the netbeam endpoint "end-to-end encrypted with the P2P ratchet — so the Citadel server never sees relay addresses". `turn_relay/socket.rs:1-5`, `:19-51`: the TURN allocation is presented to quinn as an `AsyncUdpSocket`, "so QUIC runs unchanged over the relay". `quic_transport.rs:13-26`: `QuicPath::Relayed` with a fixed `RELAYED_QUIC_MTU` and no PMTUD | The model to copy |
| Server relay | `packet_processor/raw_primary_packet.rs:231-321` `check_proxy`. Its guard at `:252-256` reads "Dropping … a client relays nothing" | Must stay. Peer relaying must **not** reuse this path (§1.2). |
| P2P session keys | Key exchange rides the server as `PeerSignal::Kex` (`peer/peer_layer.rs:1044`). Each side signs its stage with ML-DSA-65 (`peer/kex_auth.rs:1-29`). Keys are bound to `(initiator, responder, connection id)` (`peer/p2p_seal_binding.rs:1-13`) | E2E and independent of the path |
| Per-packet seal | Anti-replay PID plus AEAD tag on every layer (`citadel_crypt/src/ratchets/entropy_bank.rs:47`, `:151`) | Holds over any path |
| P2P QUIC TLS | `citadel_wire/src/standard/quic_certs.rs:34-55`, `:95-100`: `NoServerCertVerification` | QUIC is transport only. Security comes from the ratchet inside. **This matters for a forwarder (§1.1, rule S3).** |
| Certificate binding | `peer/webrtc_path/proof.rs:1-12`: sealed probes name the DTLS certificates each side sees, and the route is never promoted on a mismatch | The pattern to reuse for QUIC on PeerRelay |
| Promotion and demotion | `peer/direct_probe.rs:1-12`: a route is a candidate until a sealed probe round-trips, and is demoted when probes or acks stop. `direct_probe_link.rs:1-10` | Reused as is |
| No loss on swap | `citadel-protocol/citadel_proto/src/proto/peer/link_journal.rs` (the per-link journal, formerly `direct_journal.rs`), `peer/direct_route.rs:1-7`: unacknowledged messages are re-sent, and the receiver drops copies | Reused |
| ILM | `citadel-internal-service/intersession-layer-messaging/src/delivery.rs:1-7`: ordered, acknowledged, persistent per-device streams above the peer channel | Recovers drops end to end, whatever the path |
| QUIC datagrams on P2P | `citadel_proto/src/proto/misc/udp_internal_interface/quic.rs:51` (`read_datagram`), `:131-137` (`send_datagram`); `link/p2p/attach.rs:79-86` | The outer carrier exists |
| Version gates | `citadel_proto/src/constants.rs:38-123` (`*_SINCE`, `protocol_version_at_least`) | The pattern for `PEER_RELAY_SINCE` |
| Guarantees | No routing-guarantee trait exists. `DESIGN.md` §5.4 proposes `RoutingGuarantee` | PeerRelay joins `Optimal` and above |
| Name clash | `ErrorCode::PeerRelayNotConsented` (`citadel_io/src/error/code.rs:1307`; `packet_processor/peer/server/relay_consent.rs:1-4`) is about the **server** relaying signals | New codes must be named `Volunteer*` to avoid confusion |
| Agent wire | `PeerPathChangedNotification` (`citadel-internal-service/citadel-internal-service-types/src/lib.rs:926-936`); `P2pPathReport { Direct, Turn, ServerRelay }` (`…/turn.rs:62-69`) | Gains `peer_relay` and `via` |
| UI | `citadel-workspaces/src/lib/ice-servers/path-copy.ts:7-11`, a static record that hard-codes "Relayed via Cloudflare TURN"; Settings → `components/settings/ConnectionsSettingsTab.tsx`; messaging trust (`AutoConnectRow.tsx`, Strict / AllTrusted / NodeLevelTrusted) | The home for the toggle; trust scopes are reusable |
| Metered network / battery | No signal in the SDK or agent. The UI has `lib/device-capabilities.ts` (browser-side only) | New host input |

---

## 1. Security model

### 1.1 What travels where: three layers, and B holds keys for none of A↔C

```
A ──[ A↔B P2P QUIC (direct) ]──► B ──[ B↔C P2P QUIC (direct) ]──► C
      outer DATAGRAM frame:            outer DATAGRAM frame:
      tid_a ‖ inner_datagram           tid_c ‖ inner_datagram
                 inner_datagram = one UDP datagram of the A↔C QUIC connection
                   └─ inside it: Citadel packets sealed under the A↔C ratchet
                      (PQ KEM, keys bound to A,C,connection id, anti-replay PID, AEAD)
```

**S1. The A↔C session is set up before any tunnel exists.**
- A and C already hold a virtual connection: registered, connect accepted, and gated by the server's consent route (`relay_consent.rs:1-4`).
- Its keys come from an ML-DSA-65-signed key exchange over the server (`kex_auth.rs`), bound to the connection (`p2p_seal_binding.rs`).
- PeerRelay, like Turn, is only a **transport** for that existing connection. B never takes part in A↔C key agreement, and no key material crosses B. Rekeys chain inside the A↔C session as today.

**S2. B forwards opaque datagrams.**
- The forwarding plane sits at the outer QUIC datagram layer, below Citadel packet processing.
- B never parses, decrypts or re-seals an inner packet.
- B keeps a table `(conn_A, tid_a) ↔ (conn_C, tid_c)` and nothing else.
- Inner datagrams carry no CIDs that B reads. Tunnel ids are random per hop, so `tid_a ≠ tid_c`.

**S3. Close the QUIC-layer MITM gap.**
- P2P QUIC does not verify certificates (`quic_certs.rs:44-55`). A forwarder could terminate both inner QUIC handshakes and re-originate them.
- It would still see only ratchet ciphertext, but it would learn QUIC framing, ACK and retransmit structure, and it could shape traffic more selectively.
- **Rule:** on a PeerRelay route, the promotion probe is sealed under the A↔C session, as today, and carries the inner QUIC certificate fingerprints each end sees. This is the `RouteProof` of `webrtc_path/proof.rs:1-12`, extended to QUIC.
- A mismatch means the route is never promoted. A forwarder that terminates QUIC therefore cannot carry traffic.

**S4. Replay, reorder and drop.**
- Reorder and loss are normal UDP behaviour for the inner QUIC.
- Replays are refused twice: by inner QUIC packet numbers and AEAD, then by the ratchet's anti-replay window (`entropy_bank.rs:151`).
- Drops are recovered by QUIC retransmission. Messages lost when the route dies are recovered by `DirectJournal` re-send, then by ILM acknowledgement end to end.
- B cannot make a message arrive twice, alter one undetected, or forge one.

**S5. Tampering is detectable; dropping only looks like loss.**
- Any bit flip fails AEAD and becomes a drop.
- A therefore runs relay health on top of `direct_probe`, as follows:
  - **A↔C probe loss is high while A↔B probe loss is low.** The fault lies at B or on B's C leg. Demote the route and mark `(B, C)` as unreliable for this pair for 30 minutes, locally. This is not reported to the server and never becomes a reputation score.
  - **Selective dropping of one class** (B can guess media from packet size and timing) shows up as the same symptom on the probes, because probes are padded to the median datagram size of the class they guard.

**S6. One hop only (v1).**
- B accepts a `TunnelRequest` only when it arrives on a **Direct** A↔B route, and opens the C leg only on a **Direct** B↔C route.
  - A request over a tunnel, a TURN route or the server relay is refused (`Refused::NotDirect`).
  - Chaining is therefore impossible, and a peer relay can never quietly consume cloud bandwidth.
- **Why not multi-hop:**
  1. Each hop adds an RTT and one more human who learns metadata.
  2. Loop and amplification control would need a routed overlay, with TTLs and path signatures.
  3. With a 64-peer ego graph, a two-hop detour is rarely better than our VPS TURN.
- Revisit only with field data showing pairs that one hop does not cover (decision V10).

**S7. The forwarding plane is separate from the server relay.**
- `check_proxy`'s "a client relays nothing" guard (`raw_primary_packet.rs:252-256`) stays exactly as it is.
- Volunteer forwarding lives in a new module (`citadel_proto::proto::peer::volunteer`), which handles datagrams only.
- A bug in the volunteer path can therefore never turn a client into a relay of Citadel primary packets.

### 1.2 What B learns, and how it is minimised and disclosed

| B learns | Avoidable? | Treatment |
|---|---|---|
| That A and C talk, and when the tunnel opens and closes | No. B must open the C leg on A's behalf. | Disclosed to A and C at consent time and on the path chip ("via Sam (volunteer)"). Shown to B in its events, because hiding what B's own process knows would be theatre (V3). |
| Volume and timing per direction; packet sizes | Partly | Optional padding of inner datagrams to 3 size buckets (V7, off by default: it costs volunteer bandwidth). Byte totals appear in B's events, so B sees nothing in the UI it could not count anyway. |
| The traffic class declared in the request (Msg, File, Media) | Yes, but B needs it to enforce its own caps | Declared per tunnel, so B can refuse media. Enforcement is honest-client: B sees only bytes. A lying A is bounded by the byte caps (§1.4). |
| A's and C's IP addresses | **Nothing new.** B already has direct paths to both | A and C do **not** learn each other's addresses through PeerRelay. That is a privacy gain over Direct. |
| Message contents, file names, call media | No | Never: S1 to S3. |

**The server learns nothing per tunnel.**
- All tunnel control rides the E2E P2P channels A↔B, B↔C and A↔C (§2.3).
- With V11 = yes, the server learns only that a member is a volunteer and in which scope. It needs that for its candidate graph (§2.2).

### 1.3 Consent: three parties

**B, the volunteer.**
- Opts in with `VolunteerRelayConfig { enabled: true, .. }` (§3.1), off unless set. There is no `Default` impl, following `DirectPathPolicy` (`direct_probe.rs:17-20`).
- Chooses the scope it relays for (`RelayScope`):
  - `SameWorkspace`: A and C are both members of the workspace in which B volunteers.
  - `TrustedNode(node)`: both are in a node subtree. This reuses messaging trust's NodeLevelTrusted.
- A and C are always B's own registered peers with live Direct routes, by construction.

**A and C, the endpoints.** Each account sets a `PeerRelayUse`:
- `Never`: maps to `PathRestrictions::denying(&[PeerRelay])` in the `PathOffer` (`path_plan.rs:22`), so the server never stamps PeerRelay for that pair.
- `Volunteers(scope)`: which volunteers this account accepts as its forwarder.
- `RelayOnly` users already refuse PeerRelay (`kex_path.rs:32-46`), and stay that way.

**C consents automatically per tunnel.** When B forwards A's request, C's agent checks it against C's `PeerRelayUse` and its live connection to A. There is no prompt; a prompt per call setup would be hostile.

**Scope precedence.**
- The workspace admin sets the default for the workspace: allowed or not allowed. This is a messaging-trust-style policy enforced by the server in the stamped plan.
- A member can only narrow it, as with `AutoConnectRow`.
- Recommended default in V1.

### 1.4 Abuse controls

**Protecting B (enforced in B's pure admission core).**
- **Tunnel count.** `max_tunnels`, for example 4.
- **Bandwidth.**
  - Two token buckets: one aggregate (`max_total_kbps`) and one per tunnel (`max_tunnel_kbps`).
  - A forwarded datagram that finds its bucket empty is dropped, never queued. The inner QUIC congestion control then backs off.
- **Traffic classes.** `classes: PathClasses`, with Media off unless the volunteer enables "help with calls" (V4).
- **Metered networks and battery.**
  - `allow_metered: false`.
  - `on_battery: Never | AboveLevel(30) | Always`.
  - When conditions change, new requests are refused at once. Existing tunnels close gracefully: `Closing` is sent, followed by a 3 s drain.
  - Conditions come from the host (§3.1). Phones are covered when a native mobile agent exists; today the volunteer is a native desktop agent (V6).
- **The volunteer's own traffic comes first.**
  - Forwarded datagrams use a separate, lower-priority send queue on the outer QUIC connection.
  - When the connection's datagram send buffer is above half full, forwarded datagrams are shed before B's own datagrams are delayed.
  - B's own streams are never blocked by forwarding.
- **Emergency stop.**
  - Turning the toggle off, `SetVolunteerRelay { enabled: false }`, or the menu-bar "Stop volunteering" closes every tunnel **immediately**, with reason `VolunteerStopped` and no drain, and refuses new ones.
  - A and C fall back as in §2.5.

**Protecting B's privacy from A, against a contact-list probe.**
- A cannot use tunnel requests to enumerate B's contacts:
  - at most 1 outstanding request per (A, C), and 4 requests per minute per A;
  - B answers `Unavailable` **identically** for each of: not my peer, no Direct route, C declined, B over its caps, and A out of scope;
  - B's answer is sent after a randomised delay of 300–900 ms.
- A learns that B reaches C **only when C accepts**, which is C's consent (§2.2).

**Protecting C.**
- C accepts a `TunnelOffer` only when the A↔C session has itself announced that tunnel (the nonce binding, §2.3).
- B cannot fabricate a tunnel "from A". Even if it tried, the inner probe sealed under A↔C would fail (S3).

---

## 2. Protocol

### 2.1 Placement in the path machinery

**New variants**
- `P2pPath::PeerRelay` and `P2pRoute::PeerRelay { forwarder: u64 }` (`p2p_path.rs:14-34`).
- `RouteKind::PeerRelay { forwarder: u64 }` (`citadel_link/src/path.rs:103-115`).
  - `acknowledges()` is true. It is an end-to-end route, the same as Turn (`:126-131`).
  - `is_relay()` stays false.

**The upgrade rule is widened.** `seal.rs:66-75` re-arms upgrades only on `ServerRelay`. `DESIGN.md` §5.2 already widens this to `Turn`; PeerRelay is added too, so a relayed pair keeps trying Direct.

**Execution.**
- `execution_plan` (legacy `p2p_plan.rs:121-127`, managed `citadel_link/src/plan.rs:191-196`) maps `PathKind::PeerRelay` to a `PlanStep::PeerRelay` / `PathStage::PeerRelay`.
- Unlike Turn, its forwarder is chosen **at runtime by A from its graph**, not stamped by the server. This follows "servers verify, clients compute".

**Server-side changes.**
- `PairFeasibility.forwarder: Option<u64>` becomes `peer_relay: bool`. It is true when both sessions reported a protocol version at or above `PEER_RELAY_SINCE` at connect (the server already holds both), and the planner then drops PeerRelay if either offer refuses it. *As built (VR3):* no `PathOffer` field was added, so the Kex wire form is unchanged; see §2.8.
- `EffectivePlan.forwarder` is removed. It was never non-`None` (`path_plan.rs:59-64`), so removing it is wire-safe behind the version gate.
- The server thus *permits* PeerRelay for a pair and verifies policy and refusals. Choosing a forwarder is the client's job.

**The inner QUIC.**
- Runs over a new `PeerRelaySocket: quinn::AsyncUdpSocket`, the counterpart of `TurnRelaySocket` (`turn_relay/socket.rs:19-51`).
- Its sends are wrapped as `tid ‖ datagram` and passed to the outer A↔B connection's `send_datagram` (`udp_internal_interface/quic.rs:131-137`). Its receives come from the demultiplexed `read_datagram` (`:51`).
- `QuicPath::PeerRelayed` uses a fixed MTU:
  - `PEER_RELAY_QUIC_MTU = outer.max_datagram_size() − TUNNEL_HEADER_LEN`;
  - it is computed from the outer connection at tunnel setup and never guessed, with no PMTUD. This mirrors `RELAYED_QUIC_MTU` (`quic_transport.rs:18-19`).
  - The inner path is refused if the result is under 1200 bytes, QUIC's minimum, which can happen when the outer path's MTU is small.
- **Roles are fixed by CID.** The lower CID is the inner QUIC listener, matching `turn_p2p.rs:3-6` and the tie-breaker.

### 2.2 Discovery: how A learns that B might reach C, without B's contact list

**Three sources feed the explorer's candidate set for each target C.**

1. **Pairwise `VolunteerAdvert` from B to each peer on a Direct route.**
   - Contents: `{ seq, volunteer: bool, scope_tag, headroom: Low | Medium | High }`.
   - It rides the existing pairwise channel next to `LinkStateAdvert` (`DESIGN.md` §4.2), with the same bounds: at most one per 30 s and never retried.
   - **It carries no peer list.** It says only "I may forward, and roughly how much room I have."
2. **The server's graph, on request** (owner decision 2). The server returns, for A, the volunteers that satisfy all of:
   - (a) they are A's own registered peers, so A learns nothing new about who exists;
   - (b) they are online and advertise volunteering (V11);
   - (c) by the server's NAT view, they are hole-punch compatible with **both** A and C (`pair_feasibility(B,A) && pair_feasibility(B,C)`, `kex_path.rs:68-73`). This uses `NatClass`, never `NatType`.
   - It reveals no B↔C link. It is a prediction from NATs that the server already holds.
3. **A's own graph.** A's measured A→B edge, which must be `Active` and Direct.

**Reachability is confirmed only by a consented tunnel attempt.**
- A ranks the candidates by `rank(A→B)` plus headroom, and tries at most 2 in parallel.
- Per target, it tries at most 3 candidates per 10 minutes.
- B answers `Unavailable` without saying why (§1.4). A therefore learns "B reaches C" exactly when C has accepted being relayed for A through B.
- A **pre-flight "can you reach C?" query is deliberately absent.**
  - Within a workspace, any membership test, hashed or Bloom-filtered, is enumerable: A knows every member's CID.
  - Only consent-gated confirmation protects C (V8).

**In the graph**
- The candidate edge `A→B→C` appears as a `Candidate` with `path_kind: PeerRelay` and `routes: [{route_id, peer_cid: C, hop: 1|2, hops: 2}]`.
- Its B→C hop weight is `source: ReportedByPeer`: B reports a quantised `rtt(B,C)` bucket in `TunnelReady`, and only after C accepts.

### 2.3 Tunnel setup

All control messages are version-gated `Control`-class messages on the existing netbeam endpoints, which are end-to-end encrypted under each pair's ratchet. This is the same channel `turn_p2p.rs:8-11` uses, so no `PeerSignal` change is needed and the server sees nothing.

```
A↔C channel (whatever path is current: TURN or server relay)
 1. A → C   RelayIntent { attempt_id, forwarder: B_cid, nonce n (32 B random) }
            C records (attempt_id, B, n) for 20 s.
A↔B channel (Direct, required)
 2. A → B   TunnelRequest { req_id, target: C_cid, classes, est_kbps, n }
 3. B       admit(cfg, conditions, load, A, C, classes) → pure decision (§3.1)
B↔C channel (Direct, required)
 4. B → C   TunnelOffer { offer_id, from: A_cid, classes, n, tid_c, volunteer_label }
 5. C       accept iff: (A, B, n) matches a live RelayIntent; PeerRelayUse admits B;
            C holds a live vconn to A; version ok.  → TunnelAccept { offer_id } | TunnelDecline
 6. B → A   TunnelReady { req_id, tid_a, peer_rtt_bucket, mtu }  |  Unavailable { req_id }
            (Unavailable after a jittered 300–900 ms; identical for every refusal reason)
Inner (A↔C over PeerRelaySocket)
 7. The lower CID listens and the higher dials: an ordinary QUIC handshake, byte for byte the
    one Direct uses, over QuicPath::PeerRelayed.
 8. A sealed RouteProbe { nonce, quic_cert_fingerprints } round-trips, sealed under A↔C (S3).
    The route is a Candidate until then (direct_probe.rs), then Standby.
 9. PathSwitchConfig decides when traffic moves (§2.6). The swap is make-before-break through
    direct_route::attach and DirectJournal.
```

**Why step 1 exists: it binds the tunnel to the A↔C session.**
- C accepts B's offer only when A has announced it with the same nonce, over a channel B cannot read.
- A forwarder cannot fabricate tunnels "from A", and cannot replay an old offer: the nonce is single-use with a 20 s lifetime.

**Teardown**
- Either endpoint sends `TunnelClose { tid, reason }` to B; B closes the other leg and emits `TunnelClosed`.
- A tunnel idle for 60 s (no datagrams; inner QUIC keep-alives count) is reaped by B.
- B going away closes the outer connections, and both ends notice through probe loss.

### 2.3a As built (VR3)

- The three roles are pure state machines in `citadel_types::proto::volunteer` (`RequesterRole`, `VolunteerRole`, `TargetRole`), joined over one tunnel table by `VolunteerNode`, which also holds the version gate in both directions.
- The volunteer reserves the tunnel when it admits a request and releases it on a decline or after 10 s without an answer. The target consumes an intent only when every other condition allows the tunnel.
- `TunnelReady.peer_rtt` is optional: a volunteer without a measure of its link to the target says so. The offer carries no `volunteer_label`; the target knows the volunteer from the channel.
- `citadel_proto::proto::peer::volunteer` holds the wire form (its own topic, a versioned enum), the delayed-send queue and the driver.
- **Hookup.** A session takes part only once the application calls `set_volunteer_relay` (`NodeRequest::SetVolunteerRelay`). That call starts the session's one driver, and later calls change its settings at runtime. Each managed pair whose two ends are at `PEER_RELAY_SINCE` waits for that driver, then opens the control topic on its coordination endpoint. It also keeps the peer's facts current from its path cell: whether the route is direct, its round trip, and its largest datagram. The driver's reports arrive as `NodeResult::Volunteer`. The driver stops when the session ends.
- **Leg datagram size.** This is the live QUIC connection's `max_datagram_size()`. The route's sampler re-reads it every 2 s, so path-MTU growth is seen. The value belongs to one route: a new attach forgets it, and an earlier route's sampler cannot overwrite it. A leg stops being usable when it is no longer direct, its pair ends, or its datagram falls below QUIC's minimum plus the tunnel header. Every tunnel over it then closes `LegLost`, and the surviving end is sent `TunnelClose`.
- **Scope.** A peer appears in the session's directory only while its pair is live. One server is one tenant's workspace, so every such peer is in `SameWorkspace`. `TrustedNode` admits nobody until the application supplies a membership check (fail closed).
- **Browsers.** They have no managed pairs; their links are WebRTC and join the driver in VR4. Until then, settings given to a browser session start a driver that no link feeds, so nothing happens.

### 2.4 B's data plane

- The outer frame is `[ver: u8 = 1][tid: u32][payload…]`, carried in QUIC DATAGRAM frames on the A↔B and B↔C P2P connections.
- The receive demultiplexer on each P2P QUIC connection works as follows:
  - Frames whose first byte is the tunnel version go to the volunteer plane (at B) or to the tunnel's `PeerRelaySocket` (at A or C).
  - All other datagrams go to today's UDP channel.
  - The tag value is chosen to be distinct from the existing datagram encoding, behind the version gate.
- Per datagram, B does: look up `tid`; check the tunnel's class bucket and the aggregate bucket; rewrite the `tid`; send at low priority. There is no allocation on the hot path and no parsing of the payload.
- **Accounting.** B counts bytes per direction per tunnel for `TunnelClosed` and for the "helping N peers" indicator. A and C count the PeerRelay route's bytes in `P2pPathCell::bytes()` (`p2p_path.rs:79-80`).

### 2.4a As built (VR2)

**Framing: a channel byte, not a tag value.** Header obfuscation (`HeaderObfuscatorSettings::Enabled`) makes a Citadel packet's first byte any value at all, so no tag value can be guaranteed distinct from today's datagrams. Instead, once both ends of a direct link are at or above `PEER_RELAY_SINCE`, **every** datagram on that link starts with one channel byte: `0` for the link's own UDP traffic, `1` for a tunnel frame `[1][tid: u32 BE][payload]`. The cost is one byte per datagram on upgraded links only. Code: `citadel_types::proto::volunteer::frame`.

**The plane is generic over the link.** `ForwardingPlane<L: Leg>` (`volunteer::plane`) looks the tunnel id up, sheds when the outgoing link holds more than half its capacity (the volunteer's own traffic first), charges the buckets, rewrites the id in place and sends. It does no I/O, reads no clock and needs no tokio, so it compiles for the browser too.

**Endpoints.** `citadel_wire::udp_traversal::peer_relay::PeerRelaySocket` presents the tunnel to quinn as a socket, as `TurnRelaySocket` does for TURN. It answers to fixed documentation addresses (RFC 5737), so neither the volunteer nor the far end learns a real address from it. `QuicPath::PeerRelayed { mtu }` fixes the MTU from `frame::inner_mtu(leg_a, leg_c)` with path-MTU discovery off.

**Proof** (`citadel_wire/tests/peer_relay_tunnel.rs`, in memory):
- Two endpoints complete their own QUIC handshake through the plane and see each other's certificate digests, so the sealed probe can bind the route (S3).
- 200 kB crosses both ways intact while the 2 Mbit/s tunnel cap drops the excess and QUIC recovers it.
- A volunteer that flips one bit per frame gets no connection formed.

**S3 needs no new code.** The pair's inner connection presents the same `QuicIdentity` as a direct one, and `QUIC_CERT_BINDING_SINCE`'s sealed probe already names the digests each end sees.

**Mobile web as a volunteer (owner decision V6).** It is feasible, with code evidence:
- **The browser's direct paths are WebRTC.** An in-page agent's direct path is `peer/webrtc_path`, "between two browsers, or a browser and a native node". Native nodes have a WebRTC end too (`misc/native_rtc.rs`).
- **The datagram channel suits opaque frames.** Its datagram channel is unordered, zero-retransmit and pre-negotiated (`misc/wasm_rtc.rs`, `set_ordered(false)`, `set_max_retransmits(0)`). It already backs the UDP subsystem (`udp_internal_interface/wasm.rs`) and carries messages up to `DATAGRAM_LEN` (64 KiB). Tunnel frames ride it unchanged.
- **The in-page forwarder** is the same `ForwardingPlane` with a `Leg` over `RtcChannelSender`:
  - **backlog** = `(RTCDataChannel.bufferedAmount, 2 × MAX_BUFFERED)`, so it sheds past the channel's own 4 KiB readiness threshold;
  - **send** = `send_with_u8_array`.
  - `RtcChannelSender` gains a `backlog()` method for this (VR3).
- **The browser leg's datagram size is reported as 1252,** not 64 KiB. A larger message is split by SCTP, and on an unreliable channel losing any piece loses the message.
  - The inner MTU is then 1247, at or above QUIC's 1200.
  - On paths under about 1,300 bytes of IP MTU, SCTP still splits each datagram in two, doubling its loss exposure. The owner rule (§2.6) keeps such a volunteer from being selected unless it still measures best.
- **Limits that remain:**
  - **Endpoints stay native in v1.** A browser can forward but not be a tunnel endpoint, because the inner QUIC needs quinn on a native runtime (`peer_relay` is `cfg(not(target_family = "wasm"))`).
  - **Backgrounded tabs stop forwarding.** A mobile browser suspends a backgrounded tab, and with it the forwarding; the tunnel then fails over (§2.5) to the warm TURN allocation.

### 2.5 Failover

| Trigger | Detected by | Falls back to |
|---|---|---|
| `TunnelClose`/`Closing` from B: caps, metered network, battery, or the volunteer stopped | a control message on A↔B or C↔B | the warm standby if one exists, else the server relay |
| A↔B or B↔C Direct route lost | that route's own probes | the same |
| Inner probes stop | `direct_probe` demotion | the same; the pair marks `(B, C)` unreliable for 30 min |
| A better path appears (Direct succeeds) | rank plus hysteresis | make-before-break to Direct; the tunnel is closed after a 5 s drain |

**The fallback order uses whatever is warm.**
1. A TURN allocation still held: relay-first calls keep it until the call ends (owner decision 3).
2. Otherwise the server relay.

Demotion must go to the warm TURN standby, not the server relay. That change is already planned in `DESIGN.md` §5.2 and is reused here.

`DirectJournal` re-sends every unacknowledged message on the surviving route, and ILM covers everything above that.

### 2.6 Path ranking

The rank formula is unchanged from `DESIGN.md` §2.5: `rank = rtt + 2·jitter + 500·(−ln(1−loss)) + cost_penalty`, additive along a path.

**Cost classes**

| Path | `Cost.class` | penalty (×`policy_cost_weight`) |
|---|---|---|
| Direct | Free | 0 |
| **PeerRelay** | **Volunteer** (new) | **6** (decision V9): zero cloud cost, but it spends a person's bandwidth, so it should not beat a near-equal Direct |
| Our VPS TURN (transformer) | Operated | 10 |
| Cloudflare TURN | ThirdPartyMetered | 20 |
| Server relay | ServerMetered | 40 |

**PeerRelay's rank** is `rank(A→B) + rank(B→C, reported bucket) + forward_overhead`, where `forward_overhead` is about 1 ms of scheduling.

**Owner rule (2026-12-20, binding): a volunteer wins only by measurement.**
- Automatic selection takes PeerRelay **only when live measurement shows it is the best path for the traffic class**. Its tier never wins on its own.
- Against **every** other usable path, it must have a better round trip by `PathSwitchConfig`'s margins (20 % and 15 ms, held for `sustain`), and no worse loss.
- It loses when it is unmeasured, when a rival's round trip is unmeasured (that rival cannot be shown worse), when it ties, or when it is better by less than the margins. Ties go to the path through no one's device.
- An unmeasured volunteer is not chosen even as the only alternative, because the server relay stays available as the last resort.
- A manual pin may still choose it. "If it works, don't fix it" holds as before: no switch away from a healthy path because a volunteer appears.
- Implemented in `citadel_types::proto::volunteer_rule` (`volunteer_may_win`), applied in `path_decision::best`, the one place automatic selection chooses a replacement. Tests: `volunteer_rule_tests.rs`. This rule overrides the tier preference below wherever the two disagree.

**The tier rule (one SDK function, SSOT).**
- Tiers, in order of preference: T0 Direct, T1 PeerRelay, T2 VPS TURN, T3 Cloudflare TURN, T4 server relay.
- Let `best` = the minimum rank over all usable paths for the class.
- Choose the **first tier** whose best path has `rank ≤ best + max(PathSwitchConfig.abs_margin (15 ms), PathSwitchConfig.rel_margin (20 %) · best)`.
- This satisfies both owner rules:
  - **Preference order:** direct > peer relay > our VPS > Cloudflare > server.
  - **"Unless slower":** a VPS that is clearly slower than Cloudflare loses to it, because it falls outside the margin.
- The margins are the same two numbers `PathSwitchConfig` already uses, so there is one source of truth.

**Per class**
- Media may use PeerRelay only when the volunteer allows Media and the stamped plan's `classes_on(PeerRelay)` includes it.
- Files follow the existing `files_on_relay` rule (`p2p_path.rs:84-86`).

**Hysteresis.**
- Switching *to* PeerRelay follows `PathSwitchConfig`: at least 20 % and 15 ms better, sustained for 10 s, with a 30 s minimum stay.
- A volunteer's graceful `Closing` bypasses the dwell, as degradation does.

### 2.6a As built (VR4)

- **The path in use is a rival too.** An opportunistic upgrade compares a volunteer against the healthy current path, as well as the other candidates, on both round trip and loss. Before this fix, a volunteer with a faster round trip but more loss than the current path could win an upgrade. A failed or drained current path is not a rival.
- **What the gate sees.** A tunnel becomes a candidate (`volunteer_view`) carrying its route's own measurement, passed through untouched. `TunnelRoute` has no field for the volunteer's reported round-trip bucket, so the bucket cannot reach selection. Until the route's sealed probe and sampler give it figures, the tunnel is unmeasured and never chosen automatically, not even as the only alternative to the server relay.
- **Per class.** Messages ride it only if the volunteer granted Msg and the stamped plan allows PeerRelay for Msg. Media is the same with Media.
- **Leaving.** A volunteer winding down marks its route `Draining(VolunteerWithdrawing)`. Leaving it skips the driver's rest between moves. Nothing else does.
- **Which volunteers to ask** (`forwarders_to_try`). A volunteer must have advertised, be at the gate, and hold a direct route to us with a *measured* round trip; an unmeasured route is left out rather than ranked by guess. Candidates are ordered by that round trip, then by headroom. A target that is already direct, below the gate or not live gets no tunnel. The requester's limiter still caps how many run and how often.
- **Relay health (S5)** (`relay_fault`). It convicts a volunteer when the tunnel's loss is at least 5 %, measured for at least `sustain`, while the leg to the volunteer loses at most 1 %. Unmeasured or brief loss never convicts. The pair then avoids that volunteer for that target for 30 minutes, locally.
- **Not yet wired:** the explorer and the candidate. They need a tunnel route to select, so they land with the VR2 data-plane step, together with `P2pPath::PeerRelay`.
- **Not built:** the server graph as a candidate source (§2.2, source 2).

### 2.7 Interaction with relay-first calls

Calls still **start on TURN** (owner decision 2). A volunteer's device is the least predictable hop, and robustness comes first.

In the background:
- Direct and PeerRelay attempts run as `Candidate`s.
- After hysteresis, media moves to the best tier: Direct if it works; else PeerRelay only if it is measurably best (owner rule, §2.6) and the volunteer allows Media; else it stays on TURN.
- The TURN allocation stays warm until the call ends. A volunteer stopping mid-call therefore costs one swap, not a reconnect.

Non-call traffic (Msg, File) starts on the server relay as today, then upgrades on the same tier rule.

### 2.7a As built (VR6, from the NAT lab)

The lab's first volunteer run found the call never left TURN: selection offered a volunteer only off the server relay, and a tunnel was only requested from there. Now:
- **Exploring.** A pair asks for a tunnel from the server relay and from TURN (`explores_from`), not from Direct or from a volunteer's route.
- **Leaving TURN.** A held route is offered off TURN to a pair that carries sideways moves. It is taken as an established move, like leaving the server relay, so it does not wait for opportunistic upgrades (off by the owner's default): the volunteer must beat the TURN route's own measure past the margins, held for `sustain`, and lose no more (`volunteer_beats_turn`). A pin, a withdrawing volunteer, or an unmeasured or failed TURN route moves nothing.
- **The move.** Make-before-break through the existing sideways-move protocol (`link::p2p::moves`): both ends agree Turn → PeerRelay, the PeerRelay stage takes the route both hold, and a call keeps the TURN route warm.
- **Back to TURN.** A working volunteer is never left for TURN, so the two cannot flap. A volunteer that withdraws, fails or falls below the floor is left for TURN: by a sideways move while its route still carries, which also releases the now-redundant warm standby; or, when the volunteer stops at once (its tunnels close), by promoting the warm TURN standby, which was already open. A volunteer that stops tells both ends (`TunnelClose` on each tunnel it held), so each end releases its endpoint and its route fails at once; the lab's fallback bound is 10 s, timed from the ask to stop, so a call left silent until the loss is noticed (~30 s) fails it.
- **Browsers keep a standby too.** A browser has no link manager, so a WebRTC pair whose route is direct agrees, on its own coordination topic, to open a relay-only route beside it (`peer::p2p_standby_open`), proves it and keeps it carrying nothing. When the direct route ends, the connection moves onto it (`state_container::live_standby`) rather than to the server relay. Probe links are per route, matched by the route's certificate proof. Proved in-page by `citadel_sdk/tests/wasm_p2p_standby.rs`.
- **A call follows the promotion.** The standby's datagram channel is a live data channel, so it waits parked beside the standby (`StandbyDatagrams`) and the promotion hands it on: it becomes the connection's UDP channel, delivered on `PeerChannel::take_restored_udp` as a native standby's revived channel is, and the agent's call follows it there. The in-page test streams a call's media over it after the promotion.
- **Back to direct.** A browser pair on the relayed route that replaced its direct one moves back once a direct route works again (`peer::p2p_return`), make-before-break: a direct-only attempt runs beside the relayed route, and only once it is proven does it take the route's place, through the same move the promotion uses (`state_container::route_return`). The end that leads the pair times the tries (5 s, doubling to 5 min) and asks; the other answers; the pair is back only when both ends moved. The campaign then keeps a fresh standby beside the direct route. The in-page test follows the path back to Direct without it ever reading ServerRelay, and sees the direct route's datagram channel and the new standby.

### 2.8 Version and setting gates

- `PEER_RELAY_SINCE` is added in `constants.rs`, following the pattern at `:78-123`.
- B forwards only when A, B and C are all at or above it. Each side learns the others' versions from their existing connections.
- A peer below the gate never receives `VolunteerAdvert` or tunnel messages; the rule is to never send, rather than relying on old nodes to ignore them.
- **The server stamps `peer_relay: true` only when** both ends' connect-time protocol versions are at or above the gate (`kex_path::pair_feasibility`). An old client never reports such a version.
  - *As built (VR3):* this replaces the planned `PathOffer.peer_relay_capable` field. The capability is the version the server already holds plus the restrictions every offer already carries, so the Kex wire form does not change and there is no second source for the same fact.
- Tenant policy (`path-policy.mjs`) already enables PeerRelay. **It needs no change, and the version gate is the only thing between today and activation.** This is therefore a release-gating item: the SDK, agent and server must ship together, in one parent release (memory: batch releases).
- **Ends are native only in v1** (V6). Browser and in-page agents cannot run quinn over a tunnel.
  - Their offers always refuse PeerRelay (`kex_path::BUILD_REFUSES`), so no plan puts them at an end of a tunnel.
  - *As built (VR2/VR3), after the owner's V6 answer:* they may still volunteer as forwarders, over their WebRTC datagram channels, when directly connected to both peers (§2.4a).

---

## 3. API

### 3.1 SDK (citadel-protocol)

```rust
// citadel_types::proto::volunteer — pure, serde, no Default (PCND)
pub struct VolunteerRelayConfig {
    pub enabled: bool,
    pub max_tunnels: u16,                 // 1..=16
    pub max_total_kbps: u32,              // aggregate forwarding budget
    pub max_tunnel_kbps: u32,             // per tunnel
    pub classes: PathClasses,             // Control is implied; Media opt-in
    pub allow_metered: bool,
    pub on_battery: BatteryRule,          // Never | AboveLevel(u8) | Always
    pub scope: RelayScope,                // SameWorkspace | TrustedNode(NodeKey)
    pub idle_timeout: Duration,           // 10 s..=300 s
    pub requests_per_minute: u16,         // per requester
}
impl VolunteerRelayConfig {
    pub const DISABLED: Self = /* enabled: false, all caps 0 */;
    pub const CONSERVATIVE: Self = /* 4 tunnels, 5 Mbit/s total, 2 Mbit/s per tunnel,
                                      Control|Msg|File, unmetered only, AboveLevel(30) */;
    pub fn new(..) -> Result<Self, VolunteerConfigError>; // validates bounds
}

pub enum PeerRelayUse { Never, Volunteers(RelayScope) }   // endpoint consent, per account

pub struct NetworkConditions { pub metered: bool, pub on_battery: bool, pub battery_pct: Option<u8> }
```

**NodeBuilder**
- `with_volunteer_relay(VolunteerRelayConfig)` is **required** on peer-capable nodes once `PEER_RELAY_SINCE` ships. `DISABLED` is the explicit "no".
- It sits beside `with_path_policy` (`builder/node_builder_path_policy.rs:13`), `with_link_manager` (`node_builder_link_mode.rs:13`) and the planned `with_path_switch(PathSwitchConfig)`.
- `with_peer_relay_use(PeerRelayUse)` is set per account at connect, because it feeds `PathOffer`.

**Runtime**
- `NodeRemote::set_volunteer_relay(cfg)` and `NodeRemote::set_network_conditions(c)`. Both are `watch` channels into the admission core, and take effect without a restart.
- Lowering a cap closes the excess tunnels newest-first, with reason `CapLowered`.

**The admission core is pure (SBIO).**
- `fn admit(cfg, conditions, load, req) -> Admission` returns either `Admit` or `Refuse(VolunteerRefusal)`.
- A clock is passed in for the token buckets.
- It has no I/O, so it can be unit-tested exhaustively.

**Events (`NodeResult`)**

```rust
pub enum VolunteerEvent {
    TunnelOpened { session_cid: u64, tunnel_id: u64, between: [u64; 2], classes: PathClasses, at_ms: i64 },
    TunnelClosed { session_cid: u64, tunnel_id: u64, reason: TunnelCloseReason,
                   bytes_a_to_c: u64, bytes_c_to_a: u64, duration_ms: u64 },
    Refused      { session_cid: u64, reason: VolunteerRefusal },   // local only; never sent to A
}
pub enum TunnelCloseReason { EndpointClosed, Idle, VolunteerStopped, CapLowered,
                             Metered, Battery, LegLost, ProtocolError }
```

- Endpoints see `P2pPathStatus { path: PeerRelay, via: Some(forwarder_cid), .. }`.

### 3.2 Agent (citadel-internal-service)

**Requests**
- `GetVolunteerRelay { request_id }` and `SetVolunteerRelay { request_id, settings: VolunteerRelaySettings }`. The setting is per **device**: it governs this machine's bandwidth.
  - Settings: `{ enabled, unmetered_only, max_total_kbps, help_with_calls, scope_per_cid: Vec<(cid, RelayScope)> }`.
  - The agent persists them in its device config store, not the UI's IndexedDB, so volunteering continues while no window is open.
  - On boot the agent applies them through `with_volunteer_relay`, and at runtime through `set_volunteer_relay`.
- `SetPeerRelayUse { request_id, cid, policy: PeerRelayUse }`, the endpoint consent, per account. Persisted with account preferences (`SetAccountPreferences`, `citadel-internal-service/citadel-internal-service-types/src/lib.rs:2265`).

**Responses**
- `VolunteerRelayState { request_id, settings, active: Vec<TunnelSummary>, totals_today }`.
- `VolunteerRelayFailure { request_id, reason }`.

**Notifications**
- `VolunteerTunnelNotification { cid, event: VolunteerEvent (peer labels resolved), request_id: None }`.
  - It is **CID-routed** (B's session whose connections carry the tunnel), so it is added to `citadel-workspaces/src/lib/multi-instance/routing-rules.ts`, with the shape fixture its coverage test requires.
- `PeerPathChangedNotification` (`citadel-internal-service/citadel-internal-service-types/src/lib.rs:926-936`) gains `via: Option<PeerRelayVia { forwarder_cid: bigint, label: String }>`.
  - `P2pPathReport` (`turn.rs:62-69`) gains `PeerRelay`.
  - `PeerConnectSuccess` carries the same.
- `u64` fields are `ts(type = "bigint")`. `None` arrives as `undefined` from WASM and as `null` from the socket, so readers accept both.

**Host conditions**
- The macOS agent feeds `NetworkConditions` from `NWPathMonitor` (`isExpensive`, `isConstrained`) and IOKit power-source notifications.
- Linux uses NetworkManager's `Metered` property and UPower.
- Windows uses `NetworkCostType` and `GetSystemPowerStatus`.
- Each is an I/O adapter feeding `set_network_conditions`.

### 3.3 LiveNetworkTopology

- `NodeMetadata` gains `volunteer: Option<VolunteerMeta { headroom, scope_match: bool }>`. Per `DESIGN.md` §2.3, a forwarder stays `kind: Peer`.
- `EdgeTransport` gains `PeerRelayQuic`, and `EdgePathKind::PeerRelay` already exists in the design.
- The A→B hop of a relayed route lists two route hops, its own A↔B route and `{route_id, peer_cid: C, hop: 1, hops: 2}`. The B→C hop is derived from B's report.
- `hop_operator_learns` on these edges is `{ endpoint_ips: false (already known), payload: Ciphertext, pair_metadata: true }`. A new field states truthfully that B learns who talks to whom.

---

## 4. UI

### 4.1 Settings → Connections: "Volunteer Mode"

**Icon.** lucide **`HeartHandshake`** in the success-green token. lucide-react `^0.462.0` (`citadel-workspaces/package.json`) ships it. It reads "helping", which `Leaf` alone does not, and the green supplies the "eco" sense. `Leaf` remains available as a decoration on the live indicator if wanted.

**The row (in `ConnectionsSettingsTab.tsx`, as a new `VolunteerModeRow.tsx` to keep files at 250 lines or fewer)**

```
[♥🤝 green]  Volunteer Mode                                      [ switch ]
             Help peers having trouble connecting use your connection
             to them to help connect through.
             🔒 Your device forwards encrypted traffic it cannot read.
                Peers using you will see your name, and you'll see who
                you're helping connect.
   ── when on ──────────────────────────────────────────────────────────
   [✓] Only on Wi-Fi or unmetered networks
   Bandwidth limit   ( 1 Mbit/s | 5 Mbit/s ● | 20 Mbit/s )
   [ ] Help with calls (uses more bandwidth)
   ● Helping 2 peers now · 41 MB forwarded today            [Stop now]
   Recent
     14:02  Started helping Alex ↔ Priya (messages, files)
     13:55  Stopped helping Jo ↔ Sam: you switched to a metered network · 3.1 MB
```

**Behaviour**
- The switch sends `SetVolunteerRelay`, optimistically, and reverts with a toast on failure, the same pattern as the auto-accept switch.
- The live line updates from `VolunteerTunnelNotification`.
  - The count is in an `aria-live="polite"` region, throttled to one announcement per 10 s.
  - The recent list keeps 20 entries, in memory for this agent run.
- "Stop now" is the emergency stop. It is the same request with `enabled: false`, and is shown only while tunnels are open.
- **Copy for the scope** is a choice under "Who you help": "People in this workspace" (default), or "People in <node>". It reuses `TrustChoiceGroup`.

**Endpoint consent (Settings → Privacy)**
- "Connect through volunteers": `Volunteers in my workspace` / `Never`.
- Explanation: "If a direct connection isn't possible, a workspace member you're both connected to can carry your encrypted traffic. They can't read it, but they will know you two are talking."

### 4.2 Path chip and details

- `path-copy.ts` changes from a static `Record` to `connectionPathLabel(path, via)`, keeping one copy of each string.
  - New string: **"Via Sam (volunteer)"**, with a small green `HeartHandshake`.
  - This also fixes the hard-coded "Relayed via Cloudflare TURN" using the relay label (`DESIGN.md` P0).
- `ChatDetailsSheet` explains: "Sam is volunteering their connection. Your messages are end-to-end encrypted. Sam forwards them without being able to read them, but can see that you're connected."
- The topology view draws the volunteer node with a green ring and the `peer_relay` edges as dotted green.

### 4.3 Mobile and desktop

- **Desktop**
  - The row sits inline.
  - The menu-bar app (`apps/macos-agent`) shows "Volunteering: helping N" and a "Stop volunteering" item. This works with no window open, because the agent owns the setting.
- **Mobile web**
  - The row stacks: switch on the title line, controls full-width. Tap targets are sized in px, not rem (memory: rem shrinks at the 14 px root).
  - When the connected agent cannot volunteer (an in-page or browser agent, V6), the row is shown disabled with the line "Volunteer Mode needs the Citadel app on a computer."
  - The path chip "via Sam (volunteer)" appears on every platform, because a mobile user can be an endpoint of a relay through a native agent's volunteer.
- The change goes through the UX-O.R.A.C.L.E gate before merge and after deploy.

---

## 5. Phases, tests and decisions

### 5.1 Phases

**Prerequisites from `DESIGN.md`:**
- P0 (relay labels, pool on);
- P1 (measurement);
- P2 (graph);
- the P3 parts that are reused here: upgrade off TURN, demotion to warm TURN, `PathSwitchConfig`.

| Phase | Scope | Effort |
|---|---|---|
| **VR1: pure cores** | `VolunteerRelayConfig` / `PeerRelayUse` / `NetworkConditions` types; admission core with token buckets (clock passed in); tunnel-table state machine; tier rule in the scorer; `P2pPath`/`P2pRoute`/`RouteKind::PeerRelay` plumbing; `PairFeasibility.peer_relay`, `PathOffer.peer_relay_capable`; `PEER_RELAY_SINCE` | 1 week |
| **VR2: data plane** | Outer datagram framing and demultiplexing; `PeerRelaySocket` (`AsyncUdpSocket`); `QuicPath::PeerRelayed` with a computed MTU; low-priority forward queue and shedding; QUIC certificate fingerprints in the sealed route probe (S3) | 2 weeks |
| **VR3: control plane** | `RelayIntent` / `TunnelRequest` / `Offer` / `Accept` / `Ready` / `Close` on netbeam; nonce binding; uniform `Unavailable` with jitter; rate limits; `VolunteerAdvert`; server candidates in the server graph; `NodeResult::Volunteer*` events; runtime `set_*` | 1.5 weeks |
| **VR4: path integration** | Explorer candidates; ranking per class; hysteresis; relay-first call interplay; failover to warm TURN; relay health (S5) | 1 week |
| **VR5: agent and UI** | Requests, notifications and persistence; host-condition adapters (macOS first); CID routing plus fixture; TS bindings; `VolunteerModeRow`; consent row; path chip and details; menu-bar item | 1.5 weeks |
| **VR6: NAT lab and soak** | Three-node NAT lab on GitHub-hosted runners (perf-sensitive, never the shared Mac); privacy-text update in the terms; telemetry `PathReport` gains a `peer_relay` outcome (opt-in) | 1 week |

**Total:** about 8 weeks after the topology prerequisites, in one parent release, with all four `Cargo.toml` pins, a `--no-cache` image rebuild and sync-executor.

### 5.2 Test strategy

All tests are deterministic. Pure cores are tested without mocks, and I/O is replaced only by injected adapters.

**Unit (pure)**
- Admission: every refusal reason; bucket refill under a stepped clock; caps lowered at runtime close tunnels newest-first; metered or battery changes.
- Tier rule: a table of rank tuples, covering both owner rules. VPS beats Cloudflare when within the margin; Cloudflare beats a VPS that is more than 20 % / 15 ms slower; Direct wins near-ties against PeerRelay.
- Tunnel table: open, close and idle reaping; `tid` uniqueness per hop; no request accepted over a non-Direct leg (S6).
- Negative controls: break each rule and see the test fail.

**In-process SDK: A–B–C, with A↔C direct infeasible**
- The topology uses a deterministic in-memory datagram network: an `AsyncUdpSocket` over channels, supplied through the endpoint factory the node already takes. This is dependency injection, not test code in production paths.
- **The A↔C link does not exist in the simulated network.**
- `pair_feasibility` is not faked: `kex_path.rs:65-67` forbids a build that calls every pair direct. Infeasibility comes from the network, not the planner.
- Assertions:
  - the route goes Candidate → promoted → `P2pPath::PeerRelay { via: B }`;
  - 1 000 messages arrive in order, exactly once;
  - B's process memory and capture never contain a plaintext canary.
- **Tamper by B.** A malicious `Forwarder` implementation is passed to B. Its forwarding plane is generic over that trait for this purpose.
  - Variants: flip bits, replay captured datagrams, reorder, terminate QUIC and re-originate.
  - Expected: no duplicate or altered delivery; the route is never promoted (QUIC MITM, S3) or is demoted (bit flips); fallback to TURN or the server relay; `DirectJournal` and ILM counts match.
- **Selective drop by B** of 30 % of datagrams: demotion within the probe window, and `(B, C)` marked unreliable.
- **Caps:** with `max_tunnels = 1`, a second requester gets `Unavailable`, and A's view cannot tell it apart from "not reachable". The timing distribution is asserted against the jitter bounds.
- **Consent off.**
  - C at `Never`: the server never stamps PeerRelay, so A never sends `TunnelRequest`.
  - C at `Volunteers(TrustedNode(x))` with B outside x: C declines, and A sees `Unavailable`.
  - B `DISABLED`: no advert and identical `Unavailable` answers.
- **Fabrication:** B sends C an offer "from A" with no `RelayIntent`, and C declines.
- **Emergency stop:** every tunnel closes within 100 ms with `VolunteerStopped`; A swaps to warm TURN with no message loss.
- **Version gate:**
  - an old C means B never offers;
  - an old server stamps no `peer_relay`;
  - mixed versions keep today's behaviour.

**NAT lab (VR6)**
- The `citadel-protocol/docker/set_nat.sh` matrix, with A and C behind symmetric NATs (Direct infeasible) and B public or cone, plus a coturn container.
- Covers a real call that starts on TURN, upgrades to PeerRelay, then sees the volunteer stop.

**UI**
- Vitest for copy and `connectionPathLabel(path, via)`.
- Playwright for the toggle round-trip to the agent, the live count from a fixture notification, and the disabled state on an in-page agent.
- Each UI assertion gets a negative control.

### 5.2a Release checklist

- **Terms v4's effective date** is December 23, 2026, the day the release carrying #479 (agent 0.15.36) is expected to ship. `platform_terms.md` and `privacy_notice.md` carry it in `citadel-workspace-types` and in `citadel-workspaces/src/lib/terms/documents/`, v4 is re-pinned in `citadel-workspace-types/tests/platform_terms_version.rs`, and `legal-documents-parity.test.ts` and `terms-acceptance-modal.test.tsx` expect it. If the release is cut on another day, set that day the same way before it ships; once v4 has shipped it is never re-pinned.

### 5.3 Decisions needed from the owner

**Owner answers (2026-12-16):** the recommendations below, except:
- **V6:** mobile web may relay when it is connected directly to both peers.
- **V12:** no unmetered-network limit and no battery limit. The caps stay: 4 tunnels, 5 Mbit/s in all, 2 Mbit/s a tunnel. `VolunteerRelayConfig` therefore has no `allow_metered` or `on_battery` field, and there is no `NetworkConditions` input.
- **2026-12-20:** PeerRelay is selected automatically only when measured best (§2.6).

| # | Decision | Recommendation |
|---|---|---|
| V1 | Default endpoint consent (being relayed) | Workspace admin policy decides the default, "allowed" by default; members can narrow to `Never`. Disclose it in the terms and on the path chip. |
| V2 | Who a volunteer may relay for | Same workspace by default; node-level option. Never across workspaces in v1. |
| V3 | Does the volunteer see names? | Yes. B's process must know the CIDs anyway; hiding them in the UI would mislead. |
| V4 | Calls through volunteers | Off by default for the volunteer ("Help with calls" opt-in). Endpoints accept media when the volunteer allows it. |
| V5 | Server role | The server *permits* PeerRelay (`PairFeasibility.peer_relay`) and never picks the forwarder. Remove `EffectivePlan.forwarder`. Keep PeerRelay second in tenant order (it is already). |
| V6 | Platforms for v1 | Native agents only, as volunteer and as endpoint. Browser and in-page later, if ever. |
| V7 | Size padding against volume analysis | Off by default, with an advanced toggle. |
| V8 | Discovery | Consent-gated tunnel attempts only. No pre-flight reachability query, because it enumerates contacts. |
| V9 | Volunteer cost penalty in rank | 6, between Direct (0) and VPS (10). Tier margins equal `PathSwitchConfig`'s (20 % / 15 ms). |
| V10 | Multi-hop | No. One hop, enforced by "both legs Direct". Revisit with field data. |
| V11 | Does the server learn who volunteers? | Yes: the flag and scope only, for candidate generation. No capacity or tunnel data. |
| V12 | Default caps (`CONSERVATIVE`) | 4 tunnels, 5 Mbit/s total, 2 Mbit/s per tunnel, unmetered only, not below 30 % battery, 60 s idle timeout. |
| V13 | Release coupling | PeerRelay ships only in one parent release with server, agent and SDK together. Tenant policy already enables PeerRelay, so the version gate is the only guard. |

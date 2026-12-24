# 1. Findings

What the crate is and what the tree does today, read on master at `73158d73b`. Every later file
leans on these. Paths are from the repository root.

## 1.1 tun-rs

Read from the repository, crates.io and docs.rs on 2026-12-24.

| | |
|---|---|
| Version | 2.8.21, published 2026-12-10: fourteen days old today, the age our lock-file gate asks for |
| Licence | Apache-2.0 |
| Edition, MSRV | 2021; no `rust-version` declared. Its dependencies set the floor (tokio 1.53, nix 0.32, windows-sys 0.101) |
| Maintenance | two authors, 1,283 commits, one open issue, 1.08 M downloads, pushed this month |
| Layers | TUN (layer 3) everywhere; TAP on desktop systems. We use TUN only |
| Async | tokio or async-io, exactly one. `build_async()` gives an `AsyncDevice` with `recv`, `send`, `try_recv`, `try_send`, `readable`, `writable` |
| Sync | `build_sync()` gives a `SyncDevice`; shared between threads behind an `Arc` |
| Offload | Linux only: `offload(true)`, then `recv_multiple` splits a kernel super-packet into segments and `send_multiple` coalesces with a `GROTable`. Not with `packet_information` |
| Adopting a descriptor | `AsyncDevice::from_fd` and `SyncDevice::from_fd` take a descriptor opened by someone else |

Platforms and what each needs:

| Platform | Device | Privilege |
|---|---|---|
| Linux | `/dev/net/tun` | root or `CAP_NET_ADMIN` to create; a persistent device can be owned by a user |
| macOS | `utunN` | root |
| Windows | Wintun adapter | Administrator; `wintun.dll` beside the executable, or embedded with `wintun-embed` |
| FreeBSD, OpenBSD, NetBSD | tun | root |
| iOS, tvOS | descriptor from `NEPacketTunnelProvider` | the NetworkExtension entitlement; tun-rs finds the utun socket by a search it calls "an integration technique, not a public NetworkExtension API" |
| Android | descriptor from `VpnService` | the VPN permission prompt |

Three things to hold on to:

- **Routes.** On macOS and the BSDs tun-rs adds the device's own routes "automatically". The
  default route is ours to manage in every case.
- **Wintun.** The DLL's licence allows redistribution "alongside other software that uses the
  Software only via the Permitted API", and forbids modifying it. We ship the vendor's signed DLL
  as a file and load it by absolute path. We do not use `wintun-embed`, which loads it from memory.
- **Toolchains.** The SDK builds with 1.100.0 and declares 1.89 as the oldest consumer toolchain
  (`citadel-protocol/Cargo.toml:75-78`). tun-rs is an optional dependency, so the consumer gate's
  default build never compiles it; a second gate leg builds the `vpn` feature on 1.89 to learn the
  real floor.

The README's "Performance Benchmarks" section and its "Key Takeaways" are used in
[05-os-packets.md](05-os-packets.md).

## 1.2 Five things are called capabilities

| Where | What it is | Scope |
|---|---|---|
| SDK connect packets | `uses_filesystem` in `DoConnectStage0Packet` (`citadel-protocol/citadel_proto/src/proto/packet_crafter.rs:469-471`); the sealed `DoConnectFinalStatusPacket` (`:533`) with `path_policy`, `web_endpoint`, `server_id` | client-server; node-wide values |
| SDK `Hello` | first frame both ways on a peer connection: `settings: Vec<(SettingId, CapabilityBits)>` (`citadel-protocol/citadel_negotiation/src/frame.rs:95-121`) | peer connections only today (`citadel-protocol/citadel_proto/src/proto/peer/channel.rs:222-235`) |
| Messaging layer | `PeerCapabilities`: flags and codecs (`citadel-internal-service/intersession-layer-messaging/src/capabilities.rs`) | the messaging layer's own |
| Workspace protocol | `GetServerCapabilities` and `ServerCapabilities` (`citadel-workspace-types/src/lib.rs:379-382`, `:825-850`) | file transfer and storage; asked by windows |
| Agent to page | `ServiceConnectionAccepted` (`citadel-internal-service/citadel-internal-service-types/src/lib.rs:411`) | what this agent build can do |

Facts that decide the design:

- The connect packet's server answer is built from node-wide settings
  (`citadel-protocol/citadel_proto/src/proto/session.rs:463`). It cannot differ per member, and
  registration returns no structured payload at all.
- `Hello` is unilateral, per connection, sealed end to end, and already evolves by appended fields
  (`frame.rs:152-161`). An unreadable frame is logged and skipped
  (`citadel-protocol/citadel_proto/src/proto/peer/negotiation/driver.rs:74-81`).
- The lane that carries `Hello` starts only for a peer connection
  (`channel.rs:193-198`); a client-server channel has none.

## 1.3 Relaying today

- **Server relay.** A packet whose `target_cid` names another session is pushed onto that session's
  stream by `check_proxy`, which is handed the header's `cmd_primary` and `cmd_aux`
  (`citadel-protocol/citadel_proto/src/proto/packet_processor/raw_primary_packet.rs:231-327`). The
  payload stays sealed between the two peers.
- **Volunteer relay.** Live since protocol 0.12.18
  (`citadel-protocol/citadel_proto/src/constants_since.rs:155`). A frame is
  `[1][tunnel id][payload]`; the volunteer rewrites the id and forwards, reading nothing else
  (`citadel-protocol/citadel_types/src/proto/volunteer/frame.rs:10-17`,
  `citadel-protocol/citadel_types/src/proto/volunteer/plane.rs:82-108`). The payload is the two
  ends' own connection, sealed under their ratchet.
- **One hop.** Admission refuses unless both of the volunteer's legs are direct
  (`citadel-protocol/citadel_types/src/proto/volunteer/admission.rs:127-129`).
- **Limits.** `ResourceLimit { total, per_peer }` for bandwidth and tunnels
  (`citadel-protocol/citadel_types/src/proto/volunteer/limits.rs:16-38`). Every limit is at least
  one; there is no unlimited value.
- **Classes.** A tunnel is asked for with traffic classes, and admitted for the ones the volunteer
  offers (`admission.rs:133-137`). The classes are Control, Msg, File and Media
  (`citadel-protocol/citadel_types/src/proto/path_policy.rs:46-56`); four of eight bits are used.
- **Settings.** `GetVolunteerSettings` and `SetVolunteerSettings`
  (`citadel-internal-service/citadel-internal-service-types/src/lib.rs:2439-2450`), stored per
  account by the agent. Off unless set. No consent dialog: the switch and the terms are the consent.
- **Hosted quota.** One relay quota adds up the fields named in `billing/tiers.json:140`; TURN has
  a per-member hourly cap (`deploy/tenant-worker/control/turn-cap.mjs`). Unlimited exists only as
  an explicit grant.

## 1.4 Paths and the topology view

- Selection, ranking, switching rules, pins and warm standbys cover **peer connections only**.
  Each connection has one route, used in both directions.
- `route_race.rs` races a server's WebTransport address against its WebSocket when dialling
  (`citadel-protocol/citadel_proto/src/proto/misc/route_race.rs`). It is not peer path selection,
  and shipped agents do not race at all
  (`citadel-internal-service/citadel-internal-service/src/agent_node.rs:53`).
- Measurement is passive, every two seconds, from the QUIC connection's own counters, and is of the
  whole route. Only the first hop of a relayed route carries figures.
- The agent refuses a pin to a volunteer path with "no volunteer paths exist yet"
  (`citadel-internal-service/citadel-internal-service/src/kernel/requests/topology.rs:122`), and
  the graph draws a volunteer route as a direct edge. Both predate volunteer relaying.
- The UI's graph is React Flow, loaded with its dialog, animated only at the Full motion tier
  (`citadel-workspaces/src/lib/network-path/model.ts`,
  `citadel-workspaces/src/components/network-path/NetworkPathDialog.tsx`).

## 1.5 What "the server" is

- **Hosted.** A Durable Object runs the server kernel as WebAssembly. It accepts WebSockets it is
  handed and opens no socket of its own. It cannot own a device, forward a packet or run NAT.
- **Its host's terms.** Cloudflare's Self-Serve Subscription Agreement, section 2.2.1(j), forbids
  using the services "to provide a virtual private network or other similar proxy services". VPN
  packets must never cross the hosted server or Cloudflare's relay.
- **Native.** The self-hosted server binds TCP and QUIC on one address. Its container has no
  `NET_ADMIN` and no `/dev/net/tun` today.
- **Our two relay hosts.** `deploy/turn/inventory.json`: coturn and, where flagged, the
  WebTransport edge, on Ubuntu, set up by `deploy/turn/setup.sh`. Both are payload-blind and hold
  no Citadel identity.

## 1.6 The agent

- A plain per-user process on every OS. macOS: a menu-bar app starts it as a child, with hardened
  runtime and no entitlements (`scripts/build-macos-agent-app.sh`). Windows: a per-machine MSI
  installs it, the user's session runs it, and the binaries are not signed
  (`packaging/windows/citadel-agent.wxs`). Linux: a `.deb` with no maintainer scripts and an
  AppImage (`scripts/package-linux-agent.sh`).
- **No privileged component exists**: no daemon, service, driver, system extension or capability.
- The control socket is loopback only. Session-scoped requests pass an ownership gate; the notice
  plane needs the launch token. A local process that is not a page is not kept out, by design.
- A tray change in flight (`feat/tray-network-row`) adds a Volunteer Mode switch and a live
  traffic row to the macOS panel, behind the launch token. It is the template for a VPN row.
- Mobile is the installed web app with the in-page agent. There is no native shell.

## 1.7 The SDK's datagram path

- An unreliable channel is a `UdpChannel`: `unbounded_send`, `room`, `max_payload_len`,
  `dropped_datagrams` (`citadel-protocol/citadel_proto/src/proto/outbound_udp_sender.rs:80-139`).
  It keeps at most 512 datagrams and drops the oldest (`citadel-protocol/citadel_proto/src/constants.rs:144`).
- Every datagram is a packet with the 64-byte header, `cmd_primary = UDP` and a `cmd_aux` of
  `STREAM`, `KEEP_ALIVE` or `HOLE_PUNCH`
  (`citadel-protocol/citadel_proto/src/proto/packet.rs:174-178`,
  `citadel-protocol/citadel_proto/src/proto/packet_crafter.rs:2035-2066`).
- Sealing is one symmetric pass per layer under the session ratchet, with the header as associated
  data; 96 bytes of overhead at the level datagrams use. A 65,536-entry window refuses replays.
  Datagrams survive a rekey.
- Sessions are established with ML-KEM-1024; peer key exchange is signed with ML-DSA-65.
- Budget: 1,252 bytes per QUIC datagram at the starting MTU of 1,280
  (`citadel-protocol/citadel_wire/src/standard/quic_transport.rs:13`), more after path-MTU
  discovery on a direct path; fixed, with no discovery, through TURN or a volunteer.
- Measured (`citadel-protocol/bench/RESULTS.md`): a peer datagram stream paced at 50,000 packets
  a second loses nothing, with a median of 37 µs. Sealing 1,000 bytes takes about 2 µs.
- A client-server datagram channel needs a QUIC primary stream or a successful hole punch, is off
  by default (`constants.rs:115`), and never exists in a browser. Nothing in the link-heal code
  outside the peer paths mentions it, so it does not appear to come back after a heal; phase 0
  confirms that with a test before the fix is sized.

## 1.8 Gaps this plan has to close

1. No traffic class or packet tag for VPN.
2. `Hello` is not exchanged on client-server connections, and cannot be re-sent.
3. Relay limits have no unlimited value.
4. The client-server datagram channel does not appear to come back after a heal (to be confirmed).
5. Nothing scopes the agent's own sockets to a physical interface.
6. No privileged component, and unsigned Windows binaries.
7. An unattended node cannot sign in without a window.
8. The volunteer pin refusal and the graph's missing forwarder node are stale.

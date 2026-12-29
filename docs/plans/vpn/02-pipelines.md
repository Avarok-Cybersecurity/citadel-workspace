# 2. Three pipelines

The whole feature is three stream pipelines. I/O sits at their ends; everything between is a pure
transform over packets.

```mermaid
flowchart LR
  subgraph R["read: a client whose switch is on"]
    direction LR
    r1["OS packets<br/>get_from_os()"] --> r2["pure:<br/>tag, fragment, count"] --> r3(["the Citadel stream"])
    r3 -.-> r4["pure:<br/>reassemble, check"] -.-> r5["OS packet sink"]
  end
  subgraph E["exec: a node whose role is server"]
    direction LR
    e1(["the Citadel stream<br/>get_vpn_packets()"]) --> e2["pure:<br/>whose packet, allowed?"] --> e3["Serve<br/>(egress)"]
    e3 --> e4["pure:<br/>whose response, count"] --> e5(["the Citadel stream"])
  end
  subgraph H["hop: a node whose role is relay"]
    direction LR
    h1(["the Citadel stream"]) --> h2{"tagged VPN and<br/>VPN relay off?"}
    h2 -- "no: forward as today" --> h3(["the Citadel stream"])
    h2 -- "yes" --> h4["drop"]
  end
```

Rounded boxes are the Citadel stream, which exists. Square boxes on the outside are the only I/O
this feature adds: the OS packet device, and the exit's egress.

## 2.1 The boundary, as traits

```rust
/// One IP packet, version 4 or 6, as the OS handed it over.
pub struct Packet(pub BytesMut);

/// Packets arriving: from the OS on a client, from the egress on an exit,
/// from the Citadel stream on either.
pub trait PacketSource: Stream<Item = io::Result<Packet>> + Unpin + Send {}

/// Packets leaving.
pub trait PacketSink: Sink<Packet, Error = io::Error> + Unpin + Send {}

/// The exit's egress: what it is given goes out; what comes back is yielded.
pub trait Serve {
    type Requests: PacketSink;
    type Responses: PacketSource;
    fn split(self) -> (Self::Requests, Self::Responses);
}
```

Three functions produce the ends:

| Function | Gives | Backed by |
|---|---|---|
| `get_from_os(config)` | a `PacketSource`, a `PacketSink` and a guard that undoes the OS changes when dropped | tun-rs and the privileged helper; **new** |
| `get_vpn_packets(connection)` | a `PacketSource` of the connection's datagrams that carry the VPN tag, and a `PacketSink` that sends with it | `UdpChannel`; exists, plus the tag |
| a `Serve` value | the exit's egress | on Linux: `get_from_os()` again, configured as a gateway, plus kernel NAT |

The three pipelines are plain async functions over those ends:

```rust
pub async fn read(os: (impl PacketSource, impl PacketSink),
                  citadel: (impl PacketSource, impl PacketSink),
                  rules: ReadRules) -> Ended;

pub async fn exec(clients: impl Stream<Item = ClientStream>,
                  serve: impl Serve,
                  policy: ExecPolicy) -> Ended;

/// hop is the forwarder that exists. Its whole addition:
pub const fn forwards(tagged_vpn: bool, vpn_relay: bool) -> bool {
    !tagged_vpn || vpn_relay
}
```

A pipeline is a task. Starting it is spawning it; stopping it is dropping it, which drops the
guard, which restores the machine. There is no manager object, no registry and no state machine
outside the pipelines' own small states.

## 2.2 Roles map one to one

| Role | Pipeline |
|---|---|
| `off` | none: a VPN-tagged packet addressed to this node is dropped, and so is one it is asked to forward |
| `relay` | hop |
| `server` | exec |
| any node, switch on | read, toward a node whose role is `server` |

A packet's destination already says which applies: addressed to this node, it is handled (exec);
addressed to another, it is forwarded (hop). That is the header's `target_cid`, read where it is
read today.

## 2.3 What is pure

Each is a function from a small state and one input to outputs, with no clock, socket or device.

| Transform | Pipeline | Does |
|---|---|---|
| `outbound` | read | drops what the rules exclude; splits a packet that exceeds the stream's budget |
| `inbound` | read, exec | reassembles; discards the malformed and the stale |
| `opening` | read, exec | the three-message open: ask, grant with addresses, refuse with a reason |
| `admit` | exec | the source address must be the one granted to that sender; the destination must be allowed |
| `owner_of` | exec | maps a response's destination address to the client it belongs to |
| `count` | all | bytes per member and in total, against a limit that may be unlimited |
| `plan` | read | from the grant, the user's choices and the machine's current routes: the exact device, routes, DNS and firewall changes to ask for |
| `ruleset` | exec | from the exit's policy: the firewall text for NAT and egress rules |
| `choose` | read | which advertised server to use |

Tests use these directly with real inputs. The only stand-ins are an in-memory `PacketSource` and
`PacketSink`, which are a few lines each.

The tree already works this way in three places, and this follows them: media's sink trait over
the same two channels (`citadel-protocol/citadel_sdk/src/media/transport.rs`), the supervisor's
ports (`citadel-internal-service/citadel-internal-service/src/kernel/supervisor/ports.rs`), and the
updater's (`citadel-internal-service/citadel-internal-service/src/updater/io.rs`).

## 2.4 Where each piece lives, and why

| Piece | Layer | Why there |
|---|---|---|
| The tag, the drop check, roles in `Hello` | SDK (`citadel_proto`, `citadel_types`, `citadel_negotiation`) | only the SDK sees every connection and every forwarded packet |
| The pure transforms | a new I/O-free crate beside `citadel_media` | the same split media has: `citadel_media` is pure, `citadel_sdk::media` binds it to a connection |
| `read`, `exec`, `get_vpn_packets` | `citadel_sdk::vpn` | any SDK user gets a tunnel, not only our agent; the agent and the server kernel both call it |
| `get_from_os` | a new crate holding the tun-rs dependency | keeps an OS dependency out of `citadel_proto`, which forbids unsafe code |
| The privileged helper, OS routes, DNS, firewall | the agent's workspace | product packaging: launchd, systemd, the MSI |
| Settings, the switch, status | agent requests, then the UI | the page is the controller; the agent owns the device |
| Which nodes are advertised | the workspace server kernel | admin policy lives with roles and workspace settings |

Alternatives weighed:

- **All of it in the agent.** Rejected: the tag and the drop check must run on the workspace
  server and inside the volunteer forwarder, which are SDK code.
- **The SDK owns the device and the OS changes.** Rejected: privileges and installers differ per
  product. The SDK takes a device that is already open, or opens one when its caller is privileged.
- **The exit as its own kind of server with its own sign-in.** Rejected: an exit is any Citadel
  node with the role. No new authentication, and every existing route reaches it.
- **A separate tunnel protocol beside the session**, with keys exported from the ratchet.
  Rejected: the datagram path already seals, refuses replays and follows route changes.

## 2.5 Where the day-one contracts live

| Contract | Home | Compiled with the feature off? |
|---|---|---|
| The tag value (`cmd_aux`), the tunnel channel value, the `Vpn` class bit | beside their siblings, in `citadel_proto` and `citadel_types` | yes: inert numbers |
| `SettingId::VPN` (the sixth id) with its `RELAY` and `SERVER` bits; the appended bodies field on `Hello`, bounded on receipt | `citadel_negotiation` | yes |
| The `Hello` body types: a server's offer, the list, its signed wrapper | the pure crate, `citadel_vpn` | no |
| Frame kinds; the `Plan`, its steps and each step's undo | `citadel_vpn` | no |
| The list's signature: one more signing purpose beside the server key | the identity crate, behind a `vpn` feature of its own | no |
| The agent's three requests (read the settings, save them, act), one notification, the one view they all carry, the greeting field | a `vpn` module in the agent's types crate, beside `volunteer` | yes: shapes only |
| The VPN relay bit and the VPN pair of limits, in the volunteer settings | the agent's types crate, where the volunteer settings are | yes: shapes only |
| The advertise policy, its candidate rows, and the `UseVpn` permission | the workspace types | yes: shapes only |

Three rules that keep those honest:

- **The pure crate holds no signature primitive.** It decides, with the check handed in, the way
  the peer key-exchange module does: the keys and the pins are the application's
  (`citadel-protocol/citadel_proto/src/proto/peer/kex_auth.rs`). The server key, its derivation and
  its domain-separated signing stay in one place
  (`citadel-internal-service/citadel-identity/src/server.rs`). What is signed is the bytes that are
  sent: they are verified, and only then decoded.
- **The agent's shapes are views, not wire types.** They do not embed the `Hello` body types,
  because the types crate is always compiled and the pure crate is not. They gain their TypeScript
  export in the one commit that wires them into the request and response enums: the types hash
  covers every exported type
  (`citadel-internal-service/citadel-internal-service-types/build_types_hash.rs`), so that commit
  also rebuilds the committed WebAssembly.
- **The helper decodes a `Plan` strictly:** a version, no trailing bytes, bounded lists. The
  tolerant decoding used between peers is wrong at a privilege boundary.

## 2.6 Reused and new

| Reused as it is | |
|---|---|
| Session ratchets, post-quantum key exchange, datagram sealing, the replay window | every VPN packet |
| `UdpChannel` and its drop-oldest queue | the Citadel stream |
| Peer connect, hole punch, direct QUIC, TURN, warm standby, route moves, pins | the path to the exit |
| Server relay and the volunteer forwarder, with admission, limits and events | hop |
| `Hello` on the negotiation lane | roles |
| Volunteer settings, their page, the relay discovery | the VPN relay switch |
| The topology snapshot, its store and graph, motion tiers | the live path view |
| Reconnect notices, the settings rows, the terms gate, the what's-new modal | UI |
| `deploy/turn` tooling | the pre-deploy proof |

| New | Why it cannot be avoided |
|---|---|
| `get_from_os()` on tun-rs, with its I/O profiles | the one new kind of I/O |
| A privileged helper per OS | a device, routes, DNS and firewall rules need root or Administrator; the agent must not have them |
| The VPN tag: one `cmd_aux` value, one tunnel-frame channel, one traffic class | a forwarder has to tell VPN packets apart to apply the owner's setting |
| One drop check in each forwarder; one boolean in volunteer settings | the VPN relay switch |
| Two capability bits and one appended field in `Hello`; `Hello` re-sent on change; the lane on client-server connections | roles on every connection |
| An unlimited value in the relay limit type | the owner's default for VPN relaying |
| The pure crate and the `read` and `exec` functions | the feature itself |
| Linux `Serve`: gateway device plus a rendered firewall ruleset | the exit |
| Four agent messages and one greeting field | the switch and its settings; live status; and one request for what is neither: pause and resume, continue despite an overlap, prepare the helper, give or withdraw a consent, change the bypass list |
| Workspace policy: which nodes to advertise; the signature over the list | admin control |
| An egress scope on the agent's own sockets, and cached addresses for its own servers | otherwise the tunnel's carrier would be routed into the tunnel |
| The client-server datagram channel restored after a heal | the direct-to-server path must survive a network change |
| A start-up file for an unattended node | an exit has no window to sign in from |

## 2.7 Removed for simplicity

Earlier drafts held these. Each was cut because one of the three pipelines does not need it.

| Cut | Replaced by |
|---|---|
| A negotiated "link terms" setting in the negotiation core | three in-stream messages: ask, grant, refuse |
| A new generic advert frame on the lane | `Hello`, sent again when a role changes |
| A VPN manager, a session state machine, a server-side directory service | tasks; the list is the content of the server's `Hello` |
| A class byte in front of every datagram payload | the header's `cmd_aux`, which is already there |
| A VPN-level relay: circuits, its own forwarding table, its own end-to-end sealing | the existing relay forward plus one check |
| Separate VPN relay settings, requests, notices and a volume-quota type | one boolean; the existing limits, per class |
| VPN path ranking, quality floors, echo probes, a VPN topology builder | the existing selector, estimator and snapshot |
| Chain set-up and a separate return path as VPN work | extensions of the relay system, listed in 08 |
| A resolver on the exit | resolver addresses the exit's operator names |
| A user-space NAT engine for macOS and Windows exits | Linux exits only |
| A ticketed, standalone VPN server kernel | an exit is a node with the role |
| A workspace-protocol request to discover VPN servers | capabilities |
| Per-app split tunnelling | per-network split, which is routes |
| A scheduler for a reliable fallback lane | phase 2: a bounded lane that drops when full |
| An egress rule engine keyed by workspace role | which servers a role is shown |
| New hosted quota fields | none: nothing VPN crosses the hosted server |

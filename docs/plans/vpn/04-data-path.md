# 4. The data path

## 4.1 Default: straight to the server

```mermaid
flowchart LR
  app["apps on the client"] --> tun["tun device"]
  tun --> read["read"]
  read -- "tagged datagrams,<br/>sealed client to exit" --> exec["exec"]
  exec --> serve["Serve:<br/>gateway device + NAT"]
  serve --> net(("internet or<br/>served network"))
  net -.-> serve -.-> exec -.-> read -.-> tun -.-> app
```

The connection between `read` and `exec` is one of two that already exist:

- the client's own connection to its workspace server, when that server's role is `server`; or
- an ordinary peer connection to the node whose role is `server`.

Either way the packets ride that connection's datagram path. Nothing else is opened.

A peer connection has a datagram channel as a matter of course. A client-server connection has one
only when asked for, and it is not asked for today
(`citadel-protocol/citadel_proto/src/constants.rs:115`). The agent asks whenever it connects over
QUIC, where the channel is the connection's own datagrams and costs nothing; on any other
transport, from the next connect after the server's `Hello` says `server`.

## 4.2 Through a relay

```mermaid
flowchart LR
  read["read<br/>(client)"] -- "sealed for the exit;<br/>frame tagged VPN" --> hop{"hop:<br/>VPN relay on?"}
  hop -- "yes: forward as today" --> exec["exec<br/>(exit)"]
  hop -- "no" --> drop["dropped;<br/>the path fails over"]
  exec -.-> hop
  hop -.-> read
```

A relay here is a volunteer peer. The client and the exit still share one connection and one set
of keys; the relay moves that connection's frames and cannot open them. Our own relays, TURN and
the edge's pairs, carry the same sealed datagrams where an admin allows them, and read nothing at
all. The workspace server's own relay is not a VPN path in this release: no datagram of a peer
connection crosses it, and its proxy drops a tagged packet it is handed
([08](08-relay-and-paths.md), sections 8.1 and 8.3).

## 4.3 Longer chains and a separate way back

```mermaid
flowchart LR
  c["client"] --> a["relay A"] --> b["relay B"] --> x["exit"]
  x -. "return, by another relay" .-> r["relay C"]
  r -.-> c
```

This is what was asked for, and it is **not what the relay system does yet**: today a connection
has one route, with at most one relay, used both ways. Chains and a separate return route are
extensions of the relay system itself, for all traffic. They are sized in
[08](08-relay-and-paths.md), and VPN gains them the day relaying does, with no VPN change.

## 4.4 The packet on the wire

Outermost last. Sizes are bytes.

| Layer | Size | New? |
|---|---|---|
| The IP packet from the device | up to 1280 | |
| VPN frame kind | 1 | new |
| Citadel packet header, `cmd_primary = UDP`, `cmd_aux = VPN` | 64 | the `cmd_aux` value is new |
| Seal under the client-exit session ratchet | 32 | |
| Relay tunnel frame, only on a relayed route: `[channel][tunnel id]` | 5 | the channel value for VPN is new |
| QUIC datagram, UDP, IP | about 28 + 8 + 20 or 40 | |

**The tag** is the header's `cmd_aux`, set to a new value beside `STREAM`, `KEEP_ALIVE` and
`HOLE_PUNCH`. The sender already takes that value as a parameter; the receiver already branches on
it. A node that receives a tagged datagram hands it to `get_vpn_packets()`. A forwarder that can
read the header reads the same byte.

A volunteer forwards frames of a connection it cannot read, so it cannot see that header. For it,
the same fact is repeated on the tunnel frame: a second channel value, `[2][tunnel id]`, with the
route's own tunnel id. A VPN packet on a volunteer's route travels in that frame by itself,
beside the route's inner connection and never inside it. Inside, it would be one more sealed
packet among that connection's own, and the volunteer's check would never run. The receiving end
holds the sender to it ([08](08-relay-and-paths.md), section 8.1).

### Frame kinds

| Kind | From | Body |
|---|---|---|
| packet | either | one IP packet |
| fragment | either | packet id (2), index and last flag (1), bytes |
| ask | client | what it wants: everything, or the networks the server serves; and the member's choice about connection records ([19](19-connection-records.md), section 19.4) |
| grant | exit | the client's addresses, the resolvers, the routes, the MTU, and what the exit keeps of this tunnel |
| refuse | exit | a reason: not offered, not for you, over limit, closing, could not check, records could not be written |
| close | either | a reason |

`ask` is repeated every half second until a `grant` or `refuse` arrives, and every twenty seconds
after that as a keep-alive. The exit answers every `ask` the same way, so a lost message costs
half a second and nothing else. No reliable channel is involved. A grant that differs only in
what it says of records does not end the tunnel: `read` tells its caller and carries on.

## 4.5 Size: 1280 inside, split when the path is narrow

The device's MTU is **1280** on every platform: the smallest IPv6 allows, and small enough to fit a
single datagram on a good path.

| Path | Datagram budget | A 1280-byte packet |
|---|---|---|
| Direct, after path-MTU discovery on a 1500-byte link | about 1424 | one datagram |
| Direct, before discovery or on a narrow link | 1252 | two fragments |
| Through TURN (no discovery) | 1248 | two fragments |
| Through a volunteer, the route agreed after both legs discovered 1452 | about 1419 | one datagram |
| Through a volunteer, the route agreed at the starting MTU | about 1247 | two fragments |

The packet needs 1280 + 1 + 96 = 1377 bytes of datagram. Those figures follow from the constants in
`citadel-protocol/citadel_wire/src/standard/quic_transport.rs:13-31` and are confirmed by
measurement in phase 0. On a volunteer's route the budget is the route's agreed size, fixed when
the route was agreed: the smaller leg less the tunnel header. The frame travels beside the inner
connection, so it does not pay that connection's own overhead.

- The sender reads the live budget before every packet (`max_payload_len`). A route change or a
  finished discovery takes effect on the next packet, with nothing to renegotiate.
- A packet over budget is split into the fewest equal fragments, at most four. A budget too small
  for that ends the stream with "this path cannot carry the VPN".
- Reassembly holds at most 64 packets per stream for at most two seconds. Past either bound the
  oldest is discarded. A lost fragment loses one packet, which the inner protocol recovers.

TCP inside the tunnel learns its segment size from the device's MTU, so its segments already fit.
The exit's firewall also clamps the segment size on forwarded connections, for traffic that did not
ask. Oversized packets from the internet meet the exit's device MTU, and the kernel answers them
with the standard "too big" message, so path-MTU discovery works end to end.

## 4.6 Datagrams first, and TCP inside TCP

IP packets are loss-tolerant by design. Carrying them on a reliable, ordered stream makes two
retransmission timers fight, and one lost segment stalls every connection behind it.

- **Phase 1 carries VPN packets on datagrams only.** If the connection to the exit has no datagram
  path, the switch says so: "This network blocks the kind of connection the VPN needs."
- **Phase 2 adds a fallback**, for networks that pass only TCP: the same frames on the reliable
  stream, in a lane that holds a few dozen packets and **drops new ones when full**. Dropping is
  the point: the inner connection sees loss early and slows down, instead of the tunnel building
  seconds of queue. The lane is left the moment datagrams come back. It never runs through the
  hosted server.
- Where both ends terminate WebTransport, datagrams on it remove the need for the fallback
  ([15](15-webtransport-datagrams.md)).

## 4.7 Encryption

| Hop | Protected by |
|---|---|
| Client to exit, end to end | the Citadel session between them: ML-KEM-1024 key exchange, peer exchanges signed with ML-DSA-65, the session ratchet, one authenticated pass per datagram with the header bound in |
| Each leg of a relayed route | that leg's own connection, in addition |
| A relay | holds no key to the inner connection; it reads a channel byte and a tunnel id |

- **Post-quantum only.** Every key that protects VPN traffic comes from the SDK's existing
  ratchets. Nothing classical is added. The TLS around a browser-facing transport is a wrapper,
  as it is today; no property here rests on it.
- **No onion layering.** A relay is already blind to content, and at most one relay is on a route.
  Wrapping per hop would add bytes to every packet and a second key schedule, to hide from a relay
  only which neighbour is next, which it must know to forward. If chains arrive, the question
  returns as "should a middle relay learn the ends", and belongs to the relay system's design.
- **Replays** are refused by the datagram path's existing 65,536-entry window.
- **Order** is not kept and need not be: the protocols inside the tunnel expect that.
- **Rekeying** continues underneath. A datagram names the key version it was sealed with and is
  readable while that version is in the receiver's window.

## 4.8 Pressure and bounds

| Point | Behaviour |
|---|---|
| Client sends faster than the path | the datagram queue holds 512 and drops the oldest; `read` waits on `room()` before reading more from the device, so the OS queue, not ours, backs up |
| Exit receives faster than its egress | a bounded queue in front of `Serve`; new packets are dropped when it is full |
| Exit's egress returns faster than a client's path | that client's own datagram queue, 512, drops the oldest, counted. The exit never waits on one client, or a slow one would hold up the rest |
| A VPN frame finds a volunteer's leg past half full | it waits in the same datagram queue, and `read` then waits on `room()` as above ([08](08-relay-and-paths.md), section 8.1) |
| Any stream | reassembly bounds above; no unbounded buffer anywhere in the three pipelines |

The inbound queues the SDK hands to an application are unbounded today. The VPN receive side
drains them into its own bounded queue at once, so growth is impossible whatever the peer does.

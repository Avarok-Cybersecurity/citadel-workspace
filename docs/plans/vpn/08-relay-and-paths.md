# 8. Relaying and paths: `hop`

VPN relaying is a subset of the relaying that exists. A relay already forwards Citadel packets. A
VPN packet is a Citadel packet with a VPN tag. So the only VPN logic on a relay is one check:

> if this node's VPN relay setting is off, drop packets tagged VPN; otherwise forward exactly as today.

There is no VPN relay path, routing, selection, health check or quota machinery. Those are the
relay system's, unchanged.

## 8.1 The check, in the two places that forward

| Forwarder | Reads today | The check |
|---|---|---|
| The workspace server relaying between two peers | the packet header, including `cmd_primary` and `cmd_aux`, to route by `target_cid` (`citadel-protocol/citadel_proto/src/proto/packet_processor/raw_primary_packet.rs:231-241`) | `cmd_aux` is the VPN value: drop and count. In this release always, on every server: no datagram of a peer connection crosses the server's relay, so there is nothing for an admin to allow |
| A volunteer peer | the tunnel frame's channel byte and tunnel id (`citadel-protocol/citadel_types/src/proto/volunteer/plane.rs:82-108`) | the channel is the VPN one and the setting is off: drop |

Both are the same pure predicate, `forwards(tagged_vpn, vpn_relay)`. A dropped frame is counted
with its reason, "VPN relay is off". The two ends are not left sending into silence: a volunteer
tells them when its setting changes (section 8.2), and no end sends the server's relay a VPN
packet at all.

TURN relays and our edge's datagram pairs read nothing and check nothing. Whether VPN traffic may
use them is decided where every class's paths are decided (section 8.3), and held by the two
ends. A check at our edge was considered and refused: a relay that cannot read a packet can only
read a tag the sender chose to set, so it would stop only a sender honest enough to tag, whom the
sender's own check has already stopped. What bounds the edge is what it has: its rate limit a
session, and the workspace's relay allowance, whatever the bytes are.

**On a volunteer's route** the check rests on five things:

- **Where the frame travels.** In the route's own tunnel, on the VPN channel, beside the inner
  connection and never inside it ([04](04-data-path.md), section 4.2). There is no second tunnel:
  no second admission, and nothing more against the volunteer's tunnel limits.
- **What each end holds the other to.** A tagged packet that arrived inside the inner connection
  is dropped and counted; so is a frame on the VPN channel that does not open to a tagged packet.
  The first stops a sender walking past the volunteer's check. The second stops the VPN channel,
  unlimited by default, from carrying calls round the ordinary limit.
- **When an end sends at all.** Only while the pair's plan gives volunteer paths the class and
  the volunteer says it relays VPN. The volunteer says so itself (section 8.2), and its last
  word counts. Not the classes granted when the tunnel was admitted: a grant is fixed, so a
  volunteer that turned VPN relay off would leave both ends sending into its drop while the
  route looked healthy. The volunteer's own check stays the authority.
- **Which limits are charged.** One pair, the frame's own class's (section 8.4).
- **Room.** VPN frames share each leg with the route's own connection, which comes first: a VPN
  frame goes onto a leg only while the leg is at most half full, at an end as at the volunteer.
  At the sending end a frame that finds it fuller waits, in the datagram queue it would wait in
  on any other path, so a burst from the device is slowed and not lost. It is dropped and
  counted only when that queue is full or the leg is gone. The volunteer queues nothing, for
  anyone: what finds its outgoing leg past half full is dropped there.

## 8.2 The setting

- **One boolean, off by default**, in the volunteer settings that exist. Settings → Volunteer →
  "VPN relay" is that bit and nothing more.
- It is saved in the record the agent already keeps for volunteer settings. A record written
  before the bit existed reads as off; a test holds a record from the current release to prove it.
- **It is told in two ways, each with its own readers, and both from this one value.**
  - *The volunteer's word* is what the SDK reads, for everything it decides: whether an end
    sends, which volunteer is asked for a route, and where a route is made again. It is a
    control message of the relay system, sent to each direct peer on every change and again
    every 30 seconds. No word reads as off: a volunteer on an older release, one built without
    the feature, which never speaks, and one that has not spoken yet. An end that has just
    restarted may read off for up to 30 seconds.
  - *The `RELAY` bit of its `Hello`* ([03](03-roles-and-capabilities.md)) is the advertised
    role: what the agent, the page and the workspace server read. It decides nothing about a
    packet or a route, because the code that forwards cannot see a `Hello`.
  - A test holds the two equal for every setting, so neither can say what the other does not.
- The workspace server's own relay makes the same check, and in this release its answer is
  always no, on every server: no datagram of a peer connection crosses it, so VPN has nothing to
  ride there, and its proxy drops and counts any tagged packet it is handed. **On the hosted
  server that is also how its host's terms are kept,** and a test asserts it on every run.
- VPN relay can only be on while Volunteer Mode is on. Turning Volunteer Mode off turns both off.

## 8.3 What the existing relay system already gives VPN traffic

| Need | Where it comes from, unchanged |
|---|---|
| Finding a relay | volunteers advertise peer to peer; the explorer lists the ones to try |
| Choosing a path | the path selector, per connection: direct where possible, a relay otherwise; a volunteer is picked automatically only when measurement says it is the best path |
| Shortest, most reliable | the ranking and the measured round trip, jitter and loss it already uses |
| Fail-over | switching rules, the warm standby, make-before-break route moves; the datagram channel follows the move |
| Health | the link estimator, sampled every two seconds |
| Pinning a path by hand | the pin request and the path panel |
| Consent to be relayed | "Connect through volunteers", in Privacy |
| Limits | `ResourceLimit { total, per_peer }`, a token bucket, tunnel caps at admission |
| What a relay can see | both account ids, sizes and timing; never content |
| Which paths a class may use | the path policy the workspace server stamps on each connection |

VPN adds to that system exactly:

1. **The tag as a traffic class.** `Vpn` joins Control, Msg, File and Media in the class set, and
   the server's path policy says which kinds of path may carry it, as it does for the others.
2. **The check** of section 8.1.
3. **A route that cannot carry VPN is left for one that can** (below). The relay system's own
   fail-over does not do this, as an earlier draft said it would: such a route is a healthy one.

### Which paths carry VPN

Computed in one place, from whether the server is hosted and what the admin chose. No
configuration file names the class, and a class an operator denies outright stays denied. A
server built without the feature places the class nowhere: it does not vouch for VPN, and the
client's check then closes every path under it.

| Kind of path | Carries VPN |
|---|---|
| Direct | always |
| Through a volunteer | always, where that volunteer's own switch is on (8.2) |
| A TURN relay | when the admin allows it, and only on a relay known to be ours |
| The workspace server's own relay | never in this release. Once there is a fallback for a network with no datagram path, a self-hosted server's may, where its admin allows. A hosted server's never |
| A datagram pair on our edge | when the admin allows it: it follows the TURN rule, and is ours by construction |

- **The admin's switch** (decision 8) is one choice: VPN may cross the relays this workspace
  provides, when nothing else connects. On a self-hosted server those are the TURN servers its
  admins added. On a hosted workspace they are Citadel's own TURN hosts, any TURN server the
  workspace's admins ranked ahead of them, and the edge's pairs; what crosses Citadel's counts
  against the plan's relay allowance. The server's own relay is among them on neither: it carries
  no datagrams between members in this release, and a hosted server's is its host's besides.
- **The two ends enforce it.** Where a VPN datagram is sent: the class gate of the path the
  channel is on, read for every packet as the budget is. A refusal is typed and ends the pipeline
  with a reason; nothing is sent only to be dropped. And where one arrives: a tagged datagram
  that came by a path this end's gate closes is dropped and counted. So one modified client gets
  nothing across a relay the policy closed; two acting together could always hide VPN in
  ordinary traffic ([11](11-security.md), threat 27). A TURN relay and our edge read nothing, so
  on them these checks are the only ones there are.
- **The relay matters, not only the kind.** One TURN rule covers relays of every owner, and on a
  hosted workspace Cloudflare's is among them, whose terms forbid VPN. So a TURN route carries
  VPN only when the rule has the class and every relay on the route is known to be ours:
  - "ours" is the line the path ranking already draws from a relay's rank: Citadel's hosts, and
    a server the workspace's own admins ranked ahead of them. Cloudflare's, and a server ranked
    after, are a third party's. A self-hosted server has no relays of ours to rank against, so
    it ranks all its own as its own;
  - the end that allocated a relay knows its rank, and says which side of the line it is on
    when it offers the route, in the signalling that exists, behind a version gate;
  - everything else is closed: a third party's relay, a relay the other end did not speak for,
    an older end that says nothing. The refusal tells the two apart: the rule is closed, or
    this relay may not carry it.
- **A route that cannot carry VPN is made again on one that can.** While something on the
  connection wants VPN and its route refuses it, the heal loop asks for a route that would, when
  one is at hand: off a third party's TURN relay, off a volunteer who does not relay VPN, and
  off a relay the admin's switch keeps VPN from, for a volunteer who relays it. The new route is
  made beside the old one and taken only once it stands, with a growing wait between tries.
  Until then VPN is closed on that connection, and the page says so.
  - **Where it goes.** A TURN relay of ours first, where the admin's switch allows. Otherwise
    the route through a volunteer who relays VPN: when TURN may not carry VPN, or when a relay
    of ours could not be had. That is the owner's rule for volunteer paths: one is taken by
    choice only when it measures best, and a path that cannot be had is not a rival. From our
    relay the selector may still move to such a volunteer on its measure.
  - **It stops** once the route carries VPN, or once nothing on the connection wants VPN.
  - **It waits for a call**, like every move that is not forced.
  - **A pin holds.** It moves nothing off a path the person pinned. The reason says the pin
    holds the route there.
  - **Selection does not undo it.** While VPN is wanted and carried, the selector takes no
    route that would refuse it, however well that route measures. Without this the two would
    trade the route back and forth, an outage each time.
  - **Its limit.** The SDK has no move from a volunteer's route to a direct one. Where no relay
    of ours and no other volunteer may carry VPN, it stays closed on that connection until the
    route changes, and the page names the relay and the reason.

## 8.4 "Unlimited" quotas

The owner asked for VPN relaying to default to unlimited per user and per workspace. Those are the
existing limits, applied to the tagged class:

| Existing limit | Read as | For ordinary relaying | For the VPN class |
|---|---|---|---|
| `total` | per workspace | 5 Mbit/s by default | **unlimited** by default |
| `per_peer` | per user | 2 Mbit/s by default | **unlimited** by default |

- The limit type has no unlimited value today: every limit must be at least one. It gains one,
  explicit, and usable by either class. Nothing is implied by absence.
- The limits record gains the VPN class's pair beside the ordinary pair. The token bucket, the
  per-peer shares and the "over cap: drop, never queue" rule are the ones that exist.
- A frame is charged to one pair, its class's. VPN traffic never draws on the ordinary pair, or
  "unlimited" would mean the ordinary default; and ordinary traffic never draws on the VPN pair.
- The Volunteer → Network tab shows both pairs. "Unlimited" is a choice in the field, not a blank.
- **Hosted accounting.** Nothing VPN crosses the hosted server, so no quota of its own moves.
  Where an admin allows VPN on our relays, those bytes are TURN bytes and pair bytes: reported,
  capped and counted against the plan's relay allowance exactly as today, with no new field.
- **Tiers.** So a Free workspace can use VPN with its own exit at no cost to us, and the relay
  allowance decisions already made (an included amount per plan, overage billed on paid plans,
  unlimited only as an explicit grant) stand untouched.

## 8.5 What the user can configure, and what they cannot yet

| Asked for | Today, through the relay system | Needs |
|---|---|---|
| Default path straight to the server | yes | nothing |
| One relay between client and exit | yes: a volunteer, by automatic choice when it is best, or by pin | two stale lines removed (below) |
| Paths chosen like normal traffic: shortest, most reliable | yes: it is the same selector | nothing |
| Fail-over mid-session | yes | the heal for a route that cannot carry VPN (8.3) |
| Several relays in a chain | **no** | relay-system extension A |
| A different path for the return direction | **no** | relay-system extension B |

**Two stale lines to remove.** The agent refuses a pin to a volunteer path with "no volunteer
paths exist yet" (`citadel-internal-service/citadel-internal-service/src/kernel/requests/topology.rs:122`),
and the graph builder draws a volunteer route as a direct edge. Both predate volunteer relaying.
VPN's path view and its *Through {relay}* choice depend on their removal.

### The two extensions, sized, and whose they are

Both belong to the relay system and its design document
(`docs/plans/network-topology/VOLUNTEER-RELAY.md`), and would serve calls and messages equally.
VPN needs no change when they land, because a chain is still a relay forwarding tagged frames.

- **A. Chains.** Admission refuses unless both of a volunteer's legs are direct
  (`citadel-protocol/citadel_types/src/proto/volunteer/admission.rs:127-129`). A chain needs a
  tunnel whose far leg is another tunnel: the request names the remaining relays, each relay
  swaps the tunnel id as now, and the fixed 5-byte frame does not grow with length. Open questions
  for that design: how many relays (three at most), and whether a middle relay should learn the
  two ends. About 12 agent-days.
- **B. A route per direction.** Today one route carries both directions. The two ends would each
  send on the route they choose and accept on either, which is safe because a datagram is
  authenticated by its seal, not its path. The pin gains a direction. About 8 agent-days.

Until then the UI's advanced path disclosure offers what is true: *Automatic*, *Direct only*, or
*Through {relay}*.

## 8.6 What the live path view draws

Settings → VPN shows the route the VPN connection is on. It is the topology graph that exists,
filtered to that connection:

| Shown | From |
|---|---|
| You → relay → server | the snapshot's nodes and route hops |
| Round trip to the first hop | the link estimator |
| Relay to server | the round-trip bucket the relay reports when a tunnel opens; today it is received and unused |
| Throughput, each way | the `count` transform in `read` |
| State: active, standby, failed | the edge state the snapshot carries |
| The last arrow, server → internet | drawn by the VPN section from the server's offer; the server measures nothing beyond itself |

The agent adds one usage value (`Vpn`) to the edge's "in use by" list. No new graph, store or
builder.

## 8.7 What was cut because the relay system has it

| Cut from earlier drafts | Because |
|---|---|
| A VPN relay opt-in with its own settings record, two requests and a notification | it is one boolean in the volunteer settings |
| A VPN quota type counting gigabytes per day, per user and per workspace | the existing `total` and `per_peer` limits, with an unlimited value |
| VPN-class admission rules for tunnels | the class set and the check |
| A VPN path ranking, its own quality floors and switching thresholds | the selector treats it as the connection's traffic |
| Echo probes inside the VPN frames to measure a path | the link estimator |
| Chain set-up messages and a return-path preference as VPN messages | relay-system extensions A and B |
| VPN relays in the workspace server's advertised list | relays are found peer to peer, as now |
| A VPN-only topology builder | the snapshot, one more usage value |
| Hosted quota fields for VPN bytes | on our relays they are TURN and pair bytes, counted as today |

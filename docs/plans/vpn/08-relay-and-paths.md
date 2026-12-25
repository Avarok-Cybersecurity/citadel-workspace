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
and reported with the reason "VPN relay is off", through the outcome and the notices the forwarder
already has, so the two ends are told rather than left sending into silence.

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
  the volunteer's role says it relays VPN, read live from its `Hello` on that end's own
  connection with it. Not from the classes granted when the tunnel was admitted: a grant is
  fixed, so a volunteer that turned VPN relay off would leave both ends sending into its drop
  while the route looked healthy. The volunteer's own check stays the authority.
- **Which limits are charged.** One pair, the frame's own class's (section 8.4).
- **Room.** VPN frames share each leg with the inner connection that carries the route's
  reliable traffic. The sender waits for room on the leg, and past half full it is the VPN frame
  that waits, so a download cannot starve the route's own connection.

## 8.2 The setting

- **One boolean, off by default**, in the volunteer settings that exist. Settings → Volunteer →
  "VPN relay" is that bit and nothing more.
- It is saved in the record the agent already keeps for volunteer settings. A record written
  before the bit existed reads as off; a test holds a record from the current release to prove it.
- It appears as the `RELAY` bit in the node's `Hello` ([03](03-roles-and-capabilities.md)), so
  other nodes know before they try.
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
3. **One more thing the candidate filter looks at**: a relay whose `Hello` lacks the `RELAY` bit
   is not tried first for a connection carrying VPN traffic. Without this the design is still
   correct, because the drop and the existing fail-over handle it; with it, nobody waits.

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
  nothing across a relay the policy closed. Only two acting together do, and those could always
  hide VPN inside ordinary traffic. A TURN relay and our edge read nothing, so on them these
  checks are the only ones there are.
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
- **A route that fell to a third party's relay is made again on ours.** The TURN stage takes our
  relays first and Cloudflare's only when ours fail. Where a connection that wants VPN ends up
  on Cloudflare's, its heal loop makes the route again on a relay of ours: beside the old one,
  moving only once the new one stands, with a growing wait between tries. It stops once the
  route is ours, or once nothing on the connection wants VPN. Like every move that is not
  forced, it waits for a call. Until it succeeds VPN is closed on that connection, and the page
  says so. This is the one move between two TURN relays, and it exists for this case alone.

An earlier draft of this section spoke as if the policy could tell Cloudflare's relay from ours.
It cannot: the policy names kinds of path, so the route has to say whose relay it is on. The
owner decided on 2026-12-25 that this is built in this release rather than later.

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
| Fail-over mid-session | yes | nothing |
| Several relays in a chain | **no** | relay-system extension A |
| A different path for the return direction | **no** | relay-system extension B |

**Two stale lines to remove.** The agent refuses a pin to a volunteer path with "no volunteer
paths exist yet" (`citadel-internal-service/citadel-internal-service/src/kernel/requests/topology.rs:122`),
and the graph builder draws a volunteer route as a direct edge. Both predate volunteer relaying.
Fixing them is relay work that VPN's path view depends on.

### The two extensions, sized, and whose they are

Both belong to the relay system and its design document
(`docs/plans/network-topology/VOLUNTEER-RELAY.md`). They would serve calls and messages equally.
They are not VPN work, and VPN needs no change when they land, because a chain is still a relay
forwarding tagged frames.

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
| Hosted quota fields for VPN bytes | none are relayed there |

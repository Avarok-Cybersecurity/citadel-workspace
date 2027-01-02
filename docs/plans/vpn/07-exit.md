# 7. The exit: `exec` and `Serve`

A node whose role is `server` runs one pipeline:

```mermaid
flowchart LR
  src(["get_vpn_packets()<br/>from every client"]) --> opening["opening:<br/>ask, grant, refuse"]
  opening --> admit["admit:<br/>is the source the address<br/>this sender was granted?<br/>is the destination allowed?"]
  admit --> serve["Serve"]
  serve --> owner["owner_of:<br/>whose address is this<br/>response for?"]
  owner --> count["count against<br/>the limits"]
  count --> back(["the Citadel stream<br/>to that client"])
```

Its whole state is one table: which account holds which addresses, with a counter beside each.
Every box except `Serve` is a pure function.

## 7.1 `Serve` on Linux: the kernel does the routing

```mermaid
flowchart LR
  exec["exec"] -- "PacketSink" --> gw["gateway device<br/>(get_from_os, MTU 1280)"]
  gw --> fw["kernel: forward,<br/>egress rules, NAT"] --> up["the node's uplink"]
  up -.-> fw -.-> gw -. "PacketSource" .-> exec
```

`Serve` is a packet sink and a packet source, which is what a tun device is. On Linux the exit
opens a second kind of `get_from_os()` device, configured as a gateway, and the kernel does what
kernels do: forwards, tracks connections, translates addresses, answers oversized packets, and
resets connections it does not know.

Why the kernel and not our own translation table: it is correct for every protocol, it is fast,
it is the part of this that has decades of use, and it costs us one rendered rule file. The price
is that an exit is a Linux node. Decision 2.

The rules are **rendered by a pure function** from the exit's policy and applied by the same
privileged helper the client uses, through the same journal. On a host that already runs a
firewall whose policy is drop, the exit's own table can only restrict further: that firewall has
to admit the tunnel, and the set-up step says so instead of failing in silence
([14](14-vps-proof-and-benchmarks.md), section 14.2.1, is the worked case). A test renders every policy in the
fixture set and has the firewall's own checker parse the result.

## 7.2 NAT or routed

| Mode | Use | What the exit does |
|---|---|---|
| **Internet** (default) | browse from the exit's address | translates the clients' addresses to its own on the uplink, for IPv4 and IPv6 |
| **Networks** | reach an office or home network | advertises those networks; a client's split tunnel sends only them. Translated to the exit's address on that network, so nothing on the network needs a new route |
| Routed without translation | an operator who controls the network's routing | an advanced flag; the operator adds the return route themselves |

A client asks for "everything" or "the networks you serve". The grant says which routes it got.

## 7.3 Addresses, with the account as identity

- **IPv6: no assignment at all.** The exit names a unique-local /64. A client's address is that
  prefix followed by its 64-bit account id. Both sides compute it. Nothing can collide, nothing is
  stored, and the check "does this source belong to this sender" is a comparison.
- **IPv4: a small table.** The exit names a private pool. A client's address is granted on its
  first `ask`, kept in the table by account id, and held for a day after last use so that a
  reconnect keeps its address and its open connections.
- **Ranges are the operator's explicit choice.** There is no built-in default pool: an unset pool
  is a start-up error. Set-up proposes ranges derived from the node's identity, to make clashes
  between two workspaces unlikely, and the operator confirms them.
- **Spoofing.** `admit` drops any packet whose source is not the sender's own granted address.
  The sender is the account the session authenticated, so an address is bound to an identity the
  same way a peer's messages are.

## 7.4 DNS

- The grant names the resolvers. They are whatever addresses the operator set: public resolvers,
  or one on the served network. An unset list is a start-up error, not a silent fallback.
- The exit's egress rules allow those addresses.
- The client makes them the system's resolvers for every name and blocks DNS elsewhere
  ([06](06-client-os.md), section 6.5).
- The exit runs no resolver of its own in this plan.

## 7.5 IPv6

| Exit has | Client gets |
|---|---|
| IPv6 on its uplink | IPv6 through the tunnel, translated at the exit |
| IPv4 only | its IPv6 traffic is captured on the client and refused at once, so nothing leaks and nothing waits |

**Dual-stack by default.** An exit offers IPv6 wherever its host can forward it, and a client gets
an IPv6 address beside its IPv4 one ([18](18-ipv6.md)).

**Set-up turns forwarding on; start-up still checks it.** IPv4 forwarding is switched on for the
gateway device and the uplink only. IPv6 is different: Linux forwards it only when the host-wide
switch is on, or, on newer kernels, a per-interface one.

- **Set-up enables it, once, as a recorded step.** The per-interface switch where the kernel has
  one, and nothing host-wide changes. Otherwise the host-wide switch, with two safeguards so that
  nothing else about the machine changes:
  - router advertisements keep being accepted on the uplink (its setting is raised where it would
    otherwise stop);
  - if the host-wide switch was off before, a rule drops every forwarded IPv6 packet that is not
    the tunnel's, so the machine forwards for nobody it did not forward for before.
- The values found are recorded first and put back exactly when the exit is removed. An operator
  who declines gets a start-up file that says IPv6 is off.
- **The running exit never flips a host-wide switch.** It checks: an exit configured with an IPv6
  prefix on a host that will not forward IPv6 **refuses to start**, naming the setting. It never
  runs as a quietly IPv4-only exit.
- The exit's rules judge only traffic to or from its own device. Every other forward is left to
  the host's own rules; a machine running containers forwards already.
- The switches are checked again while running. If someone turns them off, `exec` ends with that
  reason instead of dropping in silence.

## 7.6 Egress policy

One policy per exit. All of it is rendered into the rule file.

| Rule | Default | Why |
|---|---|---|
| Private, loopback and multicast destinations, every other range that is no place on the internet, and the IPv6 ranges that carry an IPv4 address inside (mapped, NAT64, 6to4, Teredo) | blocked | a client must not reach the exit's own network through it, by any name |
| The machine's own networks: the public IPv6 network it is on and each public address of its own | blocked with the private ones | a home's devices and its router hold public addresses. Read as the exit starts and every five seconds, and refilled in the running table without resetting what the limits have counted |
| Link-local destinations and the cloud metadata addresses | blocked, and not the operator's to open | an operator who opens private destinations never means their cloud's credentials ([23](23-bypass-list-in-use.md), section 23.4) |
| The exit host's own services, except the granted resolver | blocked | the tunnel is not a way into the machine |
| Outgoing mail (TCP 25) | blocked | the commonest abuse of any exit |
| A list of further blocked ports | empty | the operator's |
| New connections per second and tracked connections, per client and for all clients together | capped, each a key of the exit section with no default | one client cannot exhaust the table, nor can many. A client's own limit is spent first, so what it refuses takes nothing from the others |
| Bandwidth per member and in total | **unlimited**, stated explicitly | the relay's own limit type and token bucket, reused |
| Connections it does not know | answered with a reset | fast fail-over after a change of server |

**Stopping one account** is done through the audience (section 7.10), and there is no separate
block list. Where the audience is the workspace, an admin takes *Use VPN* from the account: on
the workspace's server its stream ends at once, and on a member's exit as soon as the server has
told it (section 7.10). Where the audience is named people, the operator can also take the name
off the list the start-up file accepts.

**Different rules for different roles** are not a rule engine. An exit has one policy. An admin
who wants admins unrestricted and members filtered advertises two exits, and shows each role its
own (`UseVpn` and the advertised set, section 3.4).

## 7.7 Abuse and records

Traffic leaves from the operator's address. Whoever runs the exit is who a complaint reaches.

- **By default an exit records byte counts per account, and nothing else.** No destinations, no
  times of connections.
- **What a count is.** The bytes the exit carried for an account in one UTC day, both directions
  together. It is counted in `exec`, where the limit is charged, and only for a packet the limit
  let pass. So a recorded byte is a carried byte, and every host that runs an exit keeps the
  same record.
- **Where it goes.** One line a day per account in the exit's own log, written when the day
  ends and, for the unfinished day, when the exit stops. To write them the exit holds two days
  in memory, and nothing on disk. There is no store, no request and no admin view in this
  release: an operator reads the log, and how long a log is kept is theirs. A day's total shows
  which days an account used the exit, and nothing finer.
- **Connection records are off unless turned on.** The operator sets the exit's default, and
  each member can override it for their own connections. One record for each connection: its
  time, account, destination address and port, and bytes, kept for the days the operator states
  and held by the operator alone. An operator cannot refuse a member who turns them on, and is
  told so where the exit is set up. All of it is in [19](19-connection-records.md).
- With counts alone, a complaint cannot be tied to a member. That trade is the operator's, and
  is said in the set-up text.
- What the offer says is the operator's own statement. The UI words it that way.

Decision 10.

## 7.8 Where an exit can run

| Node | As an exit |
|---|---|
| A self-hosted workspace server on Linux | yes: the default "straight to the server" path. Its image holds `nft`; its operator gives the container root, `NET_ADMIN` and the tun device ([INSTALL](../../INSTALL.md), "Your server as a VPN exit") |
| A Linux machine an admin runs, signed in as a member | yes: the agent with the role, started from a start-up file, with no window |
| The hosted workspace server | **never**. It has no sockets, and its host's terms forbid it. Its role is always `off`; it advertises other nodes |
| A macOS or Windows peer | not in this plan. The same pipeline, but `Serve` would need address translation those systems do not offer the same way |
| A browser tab | never |

**The unattended node.** An exit has nobody to click "Sign In". It needs a start-up file naming the
workspace, the account's credentials file, the role, the policy above, its audience: named
accounts, or the workspace (section 7.10), and the account told when its records cannot be written
([20](20-connection-records-in-use.md), section 20.3). The agent performs the same connect a window
would ask for, through the same handlers, and then starts `exec`. It also accepts peer registration
and peer connection from its audience without anyone clicking, which a person does today. This is
new, small, and also what the pre-deploy proof uses ([14](14-vps-proof-and-benchmarks.md)).

**Privilege.** A server and an unattended node set the exit up themselves, as root. A person's
computer has its helper do it (section 7.13), and the process that holds the keys has no privilege.
Both take the same steps, from one implementation.

## 7.9 What an exit does not do

- Accept connections from the internet to a client. There is no port forwarding.
- Carry broadcast or multicast.
- Keep content. It never has it in a form worth keeping: what is HTTPS stays HTTPS.

## 7.10 Whom an exit serves, and how it knows

An offer's audience is `Workspace` or `Named`. `Workspace` means every member who holds *Use VPN*
now. The advertised list only decides who is shown a server; it admits nobody.

| Exit | How it knows an account holds the permission |
|---|---|
| The workspace server | it reads its own roles at each ask, and again when roles change |
| A node a member runs, advertised or not | the workspace server tells it, once the member asked to be confirmed to it |

**The member asks, the server tells.** When a member turns on the VPN through a computer, their
agent asks the workspace server to confirm them to it. The server then tells that computer yes or
no, and tells it again when the answer changes, so a removed permission ends the connection at
once. The computer cannot ask about anyone. If the workspace server cannot be reached, the last
yes stays good for ten minutes. The cost: the server learns that this member uses this computer
for VPN, and to which rooms and offices a computer is offered. It neither stores nor logs who
uses whose computer, and shows it to no admin.

"At once" holds while the workspace server is running and connected to the offering computer;
otherwise it is within ten minutes. The server holds the rooms and offices a computer offers to
in memory, only while that computer is connected, and neither stores nor logs them.

- **How it travels.** In the `Hello` bodies that carry the offer and the list, on each account's
  own session with its server: a member's names the computers it asks for, an offering computer's
  the rooms and offices it is offered to, and the server's the word on each account that asked.
  There is no new frame, a reconnect asks again by itself, and the agent asks, never a window.
  None of it is ever in a `Hello` to a peer, or every peer would learn who uses the exit.
- **What the word says.** That the account holds *Use VPN*, and whether it is in a room or office
  the computer is offered to, not which. In a room is who the room's own list names, or an
  office's above it: everybody in the workspace may enter its rooms, so being in the workspace
  does not count. A room whose members the computer's own account may not see counts nobody. The
  people a computer names itself are not told to the server: the computer checks its own list
  beside the server's word.
- **Who is in the rooms.** A computer offered in rooms is also told which people are named in them,
  asked or not, so that they can hear of the offer: exactly those the rooms' member lists show its
  own account, by the same check, at most 256, and again when somebody joins, leaves or is banned
  or a list is hidden. Whether one of them holds *Use VPN* is not said, because no member list
  says it: that is told only of an account that asked.
- **What the member hears back** is that it was heard, at once and before the computer is looked
  up: the same whether that computer exists, is connected, offers anything or a limit was met.
- **Limits.** An account can ask for 256 computers, thirty new ones a minute, and a computer is
  told of 256 accounts; when it is full, one that was told no makes room. A computer names at most 64
  rooms. Past a limit the reply is the same, and the server counts it, naming nobody.
- **When it ends.** Turning the VPN off, choosing another server and signing out withdraw it at
  once. A member whose session only drops keeps it for ten minutes, and the computer is told of
  changes meanwhile. Each device of an account asks for itself, and one turning off ends nothing
  another asked for. A server that restarts knows of nobody until each agent has asked again.
- **The ten minutes** are counted by the computer's own clock from when it asked for the answer
  that gave the last yes, and an offering computer asks again every five. So neither a reconnect
  nor an answer that does not name the account makes a yes last longer, and a computer that slept
  or had its clock set back holds none longer either. They are the permission's: the kill switch
  has no time limit ([24](24-when-blocking-lifts.md), section 24.1).
- **One answer goes to every node,** advertised or not: whether the account its file names can
  be told of a failed record ([20](20-connection-records-in-use.md), section 20.3). It says only
  that the account is a member and a contact of the node, which the node can see already, and
  nothing of what that account may do.
- **Accepting a peer.** A `Workspace` exit accepts a peer on the server's yes, with nobody
  clicking. A first ask waits a few seconds for the word, then is refused. A no ends that
  account's stream at once, with its reason; no word, or one that ran out, ends it with a reason
  that says the check could not be made, and the member's agent tries again.
- **An older workspace server or computer** cannot do this. The member's agent says which of the
  two needs an update and does not start the tunnel.
- **Nothing is added to what a client sends.** A signed ticket was considered and refused: its
  signature does not fit a datagram, three machines' clocks would have to agree on its expiry,
  and it revokes only as fast as it expires.
- A `Named` audience is the operator's own list. It stays with the exit, which admits each
  account by it once the server says that the account holds *Use VPN*. The offer names nobody: so
  no one the offer reaches, the workspace server included, learns who else may use the exit, and
  its digest does not change as people are added.

## 7.11 Without the workspace server

A tunnel through a member's exit crosses no server, yet it lasts only as long as both ends'
sessions with their workspace server: about a minute after the server is lost. It comes back by
itself when the session does, and with the kill switch on the machine is blocked in
between. All of it is in [21](21-without-the-workspace-server.md).

## 7.12 One exit, whatever the node

A workspace server, an unattended node and a person's computer run the same exit,
`citadel_sdk::vpn::ExitHost`. Nothing in it asks which it is. The node brings three things: its
settings, how each connection stands (served, not for it, or could not be checked), and where the
traffic leaves.

- **A node may use an exit and be one at the same time,** over different connections. A start-up
  file with both `[client]` and `[exit]` does both, and each goes on when the other
  ends.
- **What it forwards leaves by its own uplink,** never into the tunnel its own traffic takes: the
  rules of section 7.6 accept forwarded packets out of the uplink only. So traffic makes one hop,
  and no ring of nodes, however long, can send it round. What arrives from the exit's device looks
  in a routing table of its own, a copy of the uplink's default route, so the node's own full tunnel
  or its block never carries or stops a client's packet.
- **Two nodes do not use each other.** While a node's tunnel is through a peer, that peer's ask is
  refused; while a node serves a peer, its own tunnel is not opened through it. Both have a reason
  of their own, which the page says. When both ask at the same moment the lower CID's tunnel is
  the one that works: each end sees the other's ask and decides alike, with no message more.
- **Turning it off ends every stream at once,** and each client is told that the exit is no longer
  offered. A client that takes the news slowly keeps no other client's stream open.

**A member's own server is the other end like any peer.** The agent keeps the datagram channel of
its session with the server and hands it to the tunnel as it does a contact's. The server is one of
the workspace's servers in the page, under the CID 0, which no account has; it is offered on the
word of the session, whose server is proved at sign-in, and nobody else can offer it. The session
carries the tunnel, so it stays outside the tunnel in every mode, also when Citadel's own traffic
goes through it. While the server restarts, the kill switch holds, and the tunnel comes back with
the session.

**What a member cannot reach through it** is another service at the server's own address: the
rules of section 7.6 keep the exit's machine closed to its clients.

## 7.13 A person's computer lends its line

On Linux, installed from the package, the agent asks its helper to set the exit up
([06](06-client-os.md), section 6.1). It asks on a connection of its own, beside the one of the
computer's own tunnel. The exit is there for as long as that connection is: when the agent turns it
off, ends or is killed, or the helper starts again, all of it is put back. An exit has no kill
switch, because nothing of this computer depends on it.

- **The agent sends values, never text or names:** the rules of section 7.6, the packet size and
  the networks to block. The helper names the device and the uplink and writes the rules. It
  refuses a pool that the computer or its own tunnel uses, rules that would leave the surroundings
  open, and IPv6, which is not lent.
- **The exit and the computer's own tunnel do not touch each other.** Each has its own device,
  firewall table and file. Turning one off, or a failure of one, leaves the other as it is, its
  block included.
- **Nothing passes without the exit's table.** It is there before the device and is removed after
  it. Without an uplink a table that lets nothing through takes its place; with another uplink the
  exit goes over to it.
- **Somebody else may switch forwarding on for the whole computer,** as a container engine does.
  The exit goes on: its table confines what clients send, whoever switched forwarding on. The
  switch is then theirs and is not put back. If somebody switches it off, the exit ends.
- **Another firewall on the computer that drops what is forwarded is left as it is.** The exit is
  refused, or ends, with that reason.

`can_share` says whether the computer could lend its line now, or why not, and changes nothing.

## 7.14 The setting that lends it

`SetVpnOffer` saves an account's offer on its agent and applies it before it answers; `GetVpnOffer`
reads it with the state it is in. It is off until the person turns it on. It says to whom, the
limits in all and per person, and ports to block besides those of section 7.6. An offer is for at
most 256 people and 64 rooms.

| Offered to | Who hears of it | Who is served |
|---|---|---|
| everybody | every connected contact | each who asked and holds *Use VPN* |
| chosen people | those people | those of them who asked and hold *Use VPN* |
| the people of chosen rooms | the people the rooms' member lists show the lender | those of them who asked, hold *Use VPN* and are in a room |

- **Hearing of an offer is not being served.** A member asks to be confirmed only once they know
  of an offer, so the offer goes first, and to people of whom the workspace server has said
  nothing yet. It holds the computer's label, the addresses it gives out, its resolvers and its
  limits. The server's no takes it back from that person.
- **A change takes effect at once,** for people who are connected too, and the others keep their
  connection. A person taken off is told that the exit is not for them. When a room is taken off,
  everybody who was served by a room alone waits until the server has answered for the rooms that
  are left. New limits or ports start the exit anew.
- **It is lent again** when the agent starts and its account signs in, if it still can be.
- **Every window of the account is told** of a change, whichever window made it, and of an end.

What ends it. Each person who used it is told once that it is no longer offered.

| End | State |
|---|---|
| The person turns it off or signs out | `Off` |
| The helper or the computer cannot any more: another administrator's choice, no uplink, a firewall, a network that overlaps, a helper that stopped | `Ended`, with the helper's reason |
| The computer slept | `Ended`, `ComputerSlept` |
| The server that answers is not known to be the workspace's | `Ended`, `ServerNotKnown` |
| The workspace server is of a version that confirms nobody | `Ended`, `WorkspaceTooOld`; asked to lend there, the agent refuses with that reason |

After an `Ended` the setting stays as chosen and nothing is lent until the person turns it on
again or signs in anew; after `WorkspaceTooOld` it is lent again once the server confirms members.

No permission of the workspace governs lending. *Use VPN* is about using a line. An account that is
banned or removed serves nobody from then on: the server answers No for everybody who asked to be
confirmed to its computer, and names it nobody in its rooms.

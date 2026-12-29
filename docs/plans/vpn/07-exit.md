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
the workspace's server its stream ends at once, and on a member's exit at the next check. Where
the audience is named people, the operator takes the name off the list the start-up file accepts.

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
| A self-hosted workspace server on Linux | yes: the default "straight to the server" path. Its container needs the helper beside it with `NET_ADMIN` and the tun device; the server process itself stays unprivileged |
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

**Privilege.** The exit's helper applies an exit `Plan`: the gateway device, forwarding switched
on for that device, the rendered table. It is journalled and restored exactly like a client's.
The process that holds keys does not hold root, or any capability. The gateway device is a
persistent one the helper creates for the exit's user and deletes on stop
([05](05-os-packets.md), section 5.3).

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
| A node a member runs | its workspace server tells it, over the node's own session |

- **How a member's exit asks.** It names the accounts in its `Hello` to the workspace server, in
  the body the list travels in, and the server answers in its own `Hello` to that node with a
  verdict for each: yes or no. Both are sent again on change, as any `Hello` is, and whenever the
  lane opens. So there is no new frame and no request the agent builds, a reconnect asks again
  by itself, and the agent asks, never a window. At most 256 accounts; a longer list is refused
  whole, with the reason.
- **The accounts are named to the workspace server and to nobody else.** A `Hello` to a peer
  never carries them, or every peer would learn who uses the exit.
- **Only a node the admin advertises is answered,** so members cannot probe each other's roles.
  Any other node is told that it is not advertised, and nothing about any account. It serves
  nobody as `Workspace`.
- **One answer goes to every node,** advertised or not: whether the account its file names can
  be told of a failed record ([20](20-connection-records-in-use.md), section 20.3). It says only
  that the account is a member and a contact of the node, which the node can see already, and
  nothing of what that account may do.
- **When.** An account is named when it asks to be the node's peer: a `Workspace` exit accepts a
  peer on the server's yes, with nobody clicking. A first ask waits a few seconds for its
  verdict, then is refused. The server says a changed role at once. The exit names its accounts
  again every five minutes, which bounds a change that was missed.
- **A no ends that account's stream at once,** with its reason. No answer is not a no: a verdict
  stays good until two namings have gone unanswered, ten minutes, and then the stream ends with
  a reason that says the check could not be made. The time between namings is required where the
  start-up file chooses the audience, not in the exit's own section, which the workspace server
  shares and would never read it from. The ten minutes are twice it: derived, never set.
- **Nothing is added to what a client sends.** A signed ticket was considered and refused: its
  signature does not fit a datagram, three machines' clocks would have to agree on its expiry,
  and it revokes only as fast as it expires.
- **What the server learns:** that this exit is serving this account. It brokered their
  connection, so it already knew the two were connected.
- A `Named` audience is the operator's own list. It stays with the exit, which admits each
  account by it, and the offer names nobody: so no one the offer reaches, the workspace server
  included, learns who else uses the exit, and its digest does not change as people are added.
  It is not checked with the server.

## 7.11 Without the workspace server

A tunnel through a member's exit crosses no server, yet it lasts only as long as both ends'
sessions with their workspace server: about a minute after the server is lost. It comes back by
itself when the session does, and with the kill switch on the block in between lasts ten minutes
at most. All of it is in [21](21-without-the-workspace-server.md).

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
  and no ring of nodes, however long, can send it round. Where the machine routes them into its tunnel they are dropped: on a node
  whose own tunnel takes all its traffic, what it forwards needs a route of its own.
- **Two nodes do not use each other.** While a node's tunnel is through a peer, that peer's ask is
  refused; while a node serves a peer, its own tunnel is not opened through it. Both have a reason
  of their own, which the page says. When both ask at the same moment the lower CID's tunnel is
  the one that works: each end sees the other's ask and decides alike, with no message more.
- **Turning it off ends every stream at once,** and each client is told that the exit is no longer
  offered. A client that takes the news slowly keeps no other client's stream open.

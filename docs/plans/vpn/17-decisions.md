# 17. Decisions for the owner

Twelve questions, each with its options and the recommendation that was made.

**Outcome, 2026-12-24: the owner approved all twelve, with one change.** Numbers 1 to 10 and 12
stand as recommended. Number 11 was changed: WebTransport datagrams go first. Everything ships in
one integration pull request, 564. The questions are kept as they were asked.

## Already settled during planning

| Settled | By |
|---|---|
| Every node has a role, `off`, `relay` or `server`, exchanged on every connection and again on change | the owner |
| The workspace admin controls what the server advertises; that is the whole admin policy | the owner |
| Peers choose their own roles toward each other | the owner |
| Three pipelines, read, exec and hop, and nothing that does not serve one of them | the owner |
| VPN relaying is the existing relaying plus one drop check; its limits are the existing limits, unlimited by default | the owner |
| The two relay hosts may be used for the pre-deploy proof, through the deploy tooling, removed afterwards | the owner |
| The I/O profile is a detail of `get_from_os()` | the owner |
| IPv6 is an upgrade to IPv4 for the whole stack: start on what works, then move up, and keep trying ([18](18-ipv6.md)) | the owner |
| The order a client-server connection tries for datagrams is kept: its own QUIC link, then its own WebTransport link, then a hole punch ([15](15-webtransport-datagrams.md), section 15.5) | the owner |
| With Citadel itself stopped, the kill switch holds for ten minutes and then the internet returns; one line under the switch says so ([12](12-robustness.md), section 12.3) | the owner |
| Connection records are in this release: the exit operator's on/off setting, off unless turned on, shown to members before use, held by the operator only for a stated time, never by Avarok ([19](19-connection-records.md)) | the owner |
| The operator's setting is the exit's default, and each member can override it for their own connections, either way. When a record cannot be written that connection stops, and the member and the operator are both told. The default is a switch on the admin's card, which an exit's own file may fix instead; the member's is in Settings → VPN. The port a destination saw is not recorded ([19](19-connection-records.md)) | the owner |
| The line under the kill switch: "If Citadel stops or your workspace can't be reached, blocking ends after 10 minutes." ([10](10-ui-ux.md), section 10.2) | the owner |
| WebTransport stays post-quantum only: Chromium gets no WebTransport, and so none of its datagrams, until it offers a post-quantum hybrid there; it uses the WebSocket paths, and the bridge at the agent's old address stays. Safari and Firefox are admitted and keep it ([15](15-webtransport-datagrams.md), section 15.7) | the owner |
| VPN through relays reaches hosted workspaces in this release, on relays known to be ours only: closed for Cloudflare's and for any relay nobody spoke for; a route that fell to Cloudflare's is made again on ours ([08](08-relay-and-paths.md), section 8.3) | the owner |
| During a call the address family changes only when the link must be replaced anyway, lost or past the quality floor. A call starts on IPv6 if it establishes; a move only because IPv6 appeared, and the measured move back, wait for the call to end ([18](18-ipv6.md), sections 18.1 and 18.4) | the owner |

## 1. What does the next release carry? (blocks phase 1)

Phase 1 was about three weeks with four lanes when this was put, and is about four now
([16](16-phasing.md)).

- **A. Merge behind the flag, release when its gates pass.** Other work ships meanwhile.
  **Recommended.**
- B. Hold the next release until phase 1 is done.
- C. Ship sooner without the kill switch, leak rules and macOS.

## 2. Who may be an exit now? (blocks phase 1)

An exit hands packets to the internet and brings the answers back. On Linux the kernel does that
correctly for every protocol.

- **A. Linux nodes only:** a self-hosted workspace server, or a Linux machine an admin runs.
  **Recommended.**
- B. Also macOS and Windows peers now. Needs our own address translation; roughly fifteen more
  agent-days and a larger attack surface.

## 3. Hosted workspaces: whose exits? (blocks phase 1's wording)

The hosted workspace server cannot be an exit or carry VPN packets: it has no sockets, and its
host's terms forbid providing "a virtual private network or other similar proxy services"
(Cloudflare Self-Serve Subscription Agreement, 2.2.1(j)).

- **A. Bring your own exit.** An admin runs a Linux node and advertises it. We operate none.
  **Recommended for now.**
- B. We operate exits for paid plans. A later project: a shared node signing in to many
  workspaces, metering, pricing, an abuse desk, the hosting provider's own terms.
- C. Both, B later. This is what A becomes if B is ever wanted.

## 4. A peer as someone's exit: the safeguards

Peers may choose `server` toward each other. Traffic then leaves from that person's home or office
connection, under their address. A complaint about it reaches them.

Recommended, as one package:

- off by default;
- offered to **named people only**, never "everyone";
- a consent step on both sides, with the sentence about responsibility on the offering side;
- the offering side's local network and outgoing mail blocked unless they open them;
- never picked automatically;
- no UI for offering in phase 1; and it needs decision 2 answered B for macOS and Windows.

Alternative: allow "everyone in my workspace" as an audience. Not recommended.

## 5. macOS: how does the app get the privilege? (blocks phase 1)

- **A. A launch daemon inside the app, registered with `SMAppService`, opening a utun through
  tun-rs.** One approval in Login Items. No new entitlement. The same code path as Linux.
  **Recommended.**
- B. A NetworkExtension packet tunnel. The system's own VPN switch and "include all networks",
  and the only way on iOS; but a system extension, the app's first entitlements, two approvals,
  and not tun-rs's supported path on macOS.
- C. A now, B when the iOS app is built and can share it.

## 6. Windows: signing first?

The Windows binaries are not signed today. A system service that only "the installed, signed
agent" may command needs them to be.

- **A. Turn code signing on, then build Windows in phase 2.** **Recommended.**
- B. Ship the service with checks on the caller's user and install path only.
- C. Leave Windows out.

## 7. Is the kill switch on by default? (blocks phase 1)

Leak protection while connected is always on and is not a setting. This is only about what happens
when the tunnel drops without being asked to.

- **A. On.** Traffic waits; the UI says "Blocked" with "Turn VPN off" and "Pause for 5 minutes".
  **Recommended:** a VPN that quietly stops protecting is the failure people do not forgive.
- B. Off. Traffic continues unprotected, with a notice.

**Further, 2026-12-25: what lifts a block.** With the kill switch on, three things only: the
person turns the VPN off, the person pauses it for five minutes, or the ten-minute limit
passes. Every other ending keeps blocking and says why ([24](24-when-blocking-lifts.md)).
Decided by the owner the same day: while the workspace can be reached and only the VPN server
cannot, blocking has no time limit. Still open, with the owner: what signing out or removing
the account does with the VPN on.

## 8. May VPN traffic use our TURN relays when nothing else connects?

On a network that blocks UDP, a relay over TLS is the path that exists today. It uses our
bandwidth and the workspace's relay allowance.

- **A. No by default; an admin switch allows it,** counted and capped exactly as relayed calls are.
  **Recommended.**
- B. Never.
- C. Yes by default.

**As built in this release,** by the owner's decision of 2026-12-25. The approved default, no,
holds everywhere, and it is the client that enforces it. The admin's switch exists on both kinds
of server.

- Self-hosted: it opens the TURN servers its admins added.
- Hosted: it opens Citadel's relays, and any relay the workspace's admins ranked ahead of them,
  and the edge's datagram pairs. Citadel's count against the plan's relay allowance.
- Never: a workspace server's own relay, which carries no datagrams between members in this
  release and, when hosted, is its host's; Cloudflare's relay, whose terms forbid VPN; and any
  relay not known to be ours. A relay nobody spoke for, or an older end that says nothing, reads
  as closed.
- A connection that wants VPN and whose route fell to Cloudflare's relay has that route made
  again on one of ours ([08](08-relay-and-paths.md), section 8.3).

## 9. Terms (blocks the release that turns the flag on)

- **A. Platform terms version 5 in the same release,** covering: an exit can see where traffic
  goes; relaying VPN traffic; running an exit. Members accept once through the gate that exists.
  **Recommended.**
- B. No terms change; rely on the in-product consent text.

## 10. What does an exit record by default?

- **A. Byte counts per member only.** An operator may turn on connection records with a retention
  they choose, and members are shown that before using the server. **Recommended.**
- B. Connection records on by default, for abuse handling.
- C. No records ever. An operator then cannot answer a complaint even if they want to.

**Further, 2026-12-25: connection records are in this release.** The lanes had built the byte
counts alone, and the owner ruled that the operator's option ships too: an on/off setting, off
unless turned on; members are shown it before they use a server; the records are held by the
exit's operator only, for a time the operator states, never by Avarok. What a record holds, who
switches it, how long it is kept, where it is and how it leaves are in
[19](19-connection-records.md).

**Further still, the same day: a default, and each member's override.** In the owner's words:
"Like usual, the server operator sets the default rule for the workspace, then, each user can
override it." So the operator's setting is the exit's default, and a member can turn records on
or off for their own connections. When a record cannot be written: "Stop serving/stop the
connection, both users get a proper error message/notification." Both settings are switches in
the page, and a headless exit's file can still fix its default. The port a destination saw
stays unrecorded, so the data stays minimal.

**And two answers after that.** May an operator refuse to keep a member's records? "No, members
decide." So no exit can decline, and whoever sets one up is told so first. And an exit the
workspace does not advertise still tells its operator of a failed write: its start-up file
names the account ([20](20-connection-records-in-use.md), sections 20.2 and 20.3). Records ship
in the one pull request and the one release, with the rest.

## 11. WebTransport datagrams

Not used today ([15](15-webtransport-datagrams.md)).

- **A. A follow-up track after phase 1:** measure early loss, then the SDK's datagram socket, then
  the edge as a relay for peers. **Recommended.**
- B. Before VPN. It would delay phase 1 without being needed for it.
- C. Not at all.

**Outcome: changed to B, and further.** WebTransport datagrams go first, ahead of the rest, and
replace the current path for unreliable traffic. Once the measurements pass, the datagram path
ships on by default, with the current path as its fallback. For datagrams this supersedes the
earlier decision that member traffic over WebTransport stays off. VPN-tagged traffic over our own
relay still stays off unless an admin allows it (decision 8).

**Further, 2026-12-25: not in Chromium yet.** WebTransport here stays post-quantum only, and
Chromium offers no post-quantum key exchange in a WebTransport session. So Chrome and Edge use
the WebSocket paths until it does, and the bridge at the agent's old address stays for them.
Safari and Firefox do offer one, and keep WebTransport and its datagrams, as native clients do.
The edge does not become post-quantum only until Chromium's fall-back to WebSocket is proven
fast ([15](15-webtransport-datagrams.md), section 15.7).

## 12. Small defaults

Recommended together; any one can be changed without touching the rest.

- **Performance** is a visible setting under Advanced: Balanced (default on clients) or Maximum
  throughput (default on Linux exits).
- **The tray** gets a VPN row after the network row that is in flight lands.
- **The device MTU is 1280** everywhere.
- **Guests** are never shown VPN servers.
- **Naming.** The UI says "server" and "relay", never "exit node" or "hop". The kill switch is
  "Block internet if the VPN drops".
- **Not claimed.** The UI never says "anonymous".

## Decided after approval: what goes outside the VPN

The owner, 2026-12-25: "everything gets absorbed by default, except those that are defined."
So there is a bypass list, and "Reach devices on my local network" became its built-in entry:
every private range, connected or not, on by default. A person adds addresses and networks of
their own, public ones too, each as wide as a /8 or a /16 at most. Nobody else can add one. What
the tunnel needs, and DNS, always win over it ([22](22-bypass-list.md)).

## Consequences worth knowing, not decisions

- An admin cannot stop two members from tunnelling through each other: the admin's control is the
  advertised list. If a workspace must forbid it, the place is the path policy the server stamps
  on peer connections, which can refuse the VPN class. It is small, and not built unless asked for.
- Chains of several relays and a separate return path, both in the original request, are not in
  the relay system today. They are sized as relay-system work ([08](08-relay-and-paths.md),
  section 8.5) and arrive for VPN without a VPN change.
- A phone gets no tunnel until there is a native app.
- A tunnel through a member's server lasts only as long as both ends' sessions with the
  workspace server: about a minute without it. It is then opened again by itself once the
  session is back. With the kill switch on, the block in between lasts ten minutes at most;
  then the VPN turns off and that machine sends unprotected, as the line under the switch
  says. Two ways to outlast the server are sized in [16](16-phasing.md), section 16.5, and are
  still to be chosen ([21](21-without-the-workspace-server.md)).
- An operator cannot decline to hold a member's records: the owner's ruling. A member who turns
  records on is recorded at any exit, for the days that exit states and within the size it
  allows, and the operator is told so where the exit is set up.
- A member's node does not start as an exit until the account its file names can be told. If
  that account removes it as a contact later, the exit keeps running, and nobody who runs it is
  told of a failed write.
- Citadel's own connections stay outside the tunnel unless the account sends them through it too
  ([06](06-client-os.md), section 6.4). While they are outside, the people you connect to
  directly, for chat, files or calls, see your real address.
- With them sent through, a contact is reached over the workspace server while no tunnel is up,
  and a volunteer can carry the VPN only if it was already carrying it.
- With *Local network* on, a private address that is not on the network a machine joined goes
  to that network's router. The page says so, and turning the entry off is one step.
- No exit forwards to a cloud's metadata address, whatever its operator opened
  ([23](23-bypass-list-in-use.md), section 23.4).

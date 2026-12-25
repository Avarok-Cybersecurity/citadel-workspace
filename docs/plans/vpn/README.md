# VPN: the plan

Status: **approved** (2026-12-24). The owner approved all twelve decisions, with one change:
WebTransport datagrams go first. The work is in integration pull request 564 (branch `feat/vpn`),
behind the `vpn` feature. This folder is the plan; it holds no code.

The request: multi-OS VPN support using [tun-rs](https://github.com/tun-rs/tun-rs), SBIO-compliant,
all of it behind a compile flag, at the layer of the stack that fits best. A node learns what the
other end offers when a Citadel connection is established; a switch in Settings turns the tunnel
on; relaying VPN traffic is a volunteer choice that is off by default.

## The design in one screen

Three pipelines, and nothing else. Each is a stream of packets with I/O only at its ends.

| Pipeline | Who runs it | Shape |
|---|---|---|
| **read** | a client whose switch is on | OS packets → the Citadel stream (and back) |
| **exec** | a node whose role is `server` | the Citadel stream → Serve → response → the Citadel stream |
| **hop** | a node whose role is `relay` | the Citadel stream → the Citadel stream: the relay that exists today, plus one check |

- A VPN packet is an ordinary Citadel datagram with a VPN type tag in the packet header. Sealing,
  replay protection, routes, relays, fail-over and limits are the ones every datagram already has.
- The only new I/O is the OS packet device (tun-rs). The Citadel stream exists. The exit's egress
  (`Serve`) is, on Linux, a second use of the same device plus the kernel's NAT.
- A relay's whole VPN logic is: *if my VPN relay setting is off, drop packets tagged VPN*.
- Roles (`off`, `relay`, `server`) are two capability bits in the `Hello` every connection already
  opens with. The workspace server's `Hello` also carries the list of VPN servers its admin chose to
  advertise.

Start with [02-pipelines.md](02-pipelines.md).

## Files

| File | What it settles |
|---|---|
| [01-findings.md](01-findings.md) | What tun-rs is, and what the tree does today, with file and line |
| [02-pipelines.md](02-pipelines.md) | The three pipelines, their traits, layer placement, reused versus new, what was cut |
| [03-roles-and-capabilities.md](03-roles-and-capabilities.md) | Roles, the capabilities exchange, the advertised server list, peers, consent |
| [04-data-path.md](04-data-path.md) | Path diagrams, the packet on the wire, MTU, fragmentation, encryption |
| [05-os-packets.md](05-os-packets.md) | `get_from_os()`: tun-rs, I/O profiles, offload, performance targets |
| [06-client-os.md](06-client-os.md) | Privileges per OS, routes, DNS, kill switch, crash-safe cleanup, WASM and mobile |
| [07-exit.md](07-exit.md) | `exec` and `Serve`: NAT, addresses, DNS, IPv6, egress policy, abuse controls |
| [08-relay-and-paths.md](08-relay-and-paths.md) | `hop`: the existing relay plus one check; paths, fail-over, limits |
| [09-build-flag.md](09-build-flag.md) | The `vpn` feature across three cargo workspaces, WASM, the UI, CI proof |
| [10-ui-ux.md](10-ui-ux.md) | Settings → VPN, Volunteer → VPN relay, states, prompts, layouts, tray |
| [11-security.md](11-security.md) | Threat model, mitigations, what is out of scope |
| [12-robustness.md](12-robustness.md) | Failure modes, bounds, observability |
| [13-testing.md](13-testing.md) | Unit, netns, per-OS, leak, chaos, negative controls |
| [14-vps-proof-and-benchmarks.md](14-vps-proof-and-benchmarks.md) | The pre-deploy proof on our two relay hosts; I/O profile benchmarks |
| [15-webtransport-datagrams.md](15-webtransport-datagrams.md) | Whether WebTransport datagrams are used today (no), and what it takes |
| [16-phasing.md](16-phasing.md) | Phases, effort, risk, what fits the next release |
| [17-decisions.md](17-decisions.md) | The owner's decisions, each with options, the recommendation and the outcome |
| [18-ipv6.md](18-ipv6.md) | IPv6 as an upgrade to IPv4: a transport rule for the whole stack |
| [19-connection-records.md](19-connection-records.md) | What an exit records of a connection, who decides, how a member's choice reaches it, where the records are |
| [20-connection-records-in-use.md](20-connection-records-in-use.md) | The words and switches for records, the notifications, threats, tests, size and build order |
| [21-without-the-workspace-server.md](21-without-the-workspace-server.md) | What a tunnel does when its workspace server is lost, and the ten-minute limit on blocking |
| [22-bypass-list.md](22-bypass-list.md) | What goes outside the VPN: the bypass list, its built-in *Local network* entry, what a person may add, what wins over it, where bypassed traffic goes |
| [23-bypass-list-in-use.md](23-bypass-list-in-use.md) | The page and its words for the list, an unattended node's keys, what no exit forwards, sizes |
| [24-when-blocking-lifts.md](24-when-blocking-lifts.md) | The kill switch's whole rule: the three things that lift a block, what every other ending does, an unattended machine's keys, the two proofs before release |

## Summary

1. The tunnel is three stream pipelines: read on the client, exec on the exit, hop on a relay.
2. VPN packets are tagged Citadel datagrams; nothing about sealing, routing or relaying is new.
3. The only new I/O is the tun device, opened by a small privileged helper and handed to the agent.
4. Roles travel in the existing `Hello`, on every client-server and peer connection, and again
   whenever a role changes.
5. The workspace admin decides which nodes the server advertises; peers may also offer roles to
   each other directly, with consent on both sides.
6. A relay never sees plaintext, and forwards VPN traffic only if its owner turned VPN relay on.
7. An exit in this plan is a Linux node. The hosted workspace server cannot be one: it has no
   sockets, and its host's terms forbid VPN service.
8. The path, relay choice, fail-over and limits come from the relay system that exists. Chains
   longer than one relay and split forward and return paths are extensions of that system.
9. WebTransport carries only a reliable stream today. Datagrams on it are the first piece of
   work, approved to go ahead of the tunnel.
10. Phase 1 is about 118 agent-days, about four weeks with four lanes. It merges behind the `vpn`
    feature and ships when its leak, crash and security gates pass.

## Decisions, approved

All twelve were approved on 2026-12-24. The bold text is what was approved; number 11 was changed
from the recommendation. Details and options are in [17-decisions.md](17-decisions.md).

1. **Scope of the next release.** **Phase 1 as written in 16-phasing.md**, merged behind the flag
   and released when its gates pass, rather than a thinner tunnel without leak protection.
2. **Who may be an exit now.** **Linux nodes only** (a self-hosted workspace server, or a Linux
   machine an admin runs). macOS and Windows peers as exits wait for a later phase.
3. **Hosted workspaces.** The hosted server never carries VPN packets. **Bring your own exit node
   now; exits we operate are a later, separately priced decision.**
4. **A peer as someone's exit.** **Off by default, named people only, a consent step on both
   sides, local network and mail ports blocked.**
5. **macOS privileges.** **A launch daemon registered through `SMAppService`, with tun-rs**, now;
   a NetworkExtension tunnel later, when the iOS app needs one anyway.
6. **Windows.** A system service and Wintun need signed binaries. **Turn code signing on first;
   Windows follows in phase 2.**
7. **Kill switch default.** **On**: if the tunnel drops, traffic waits instead of leaking. Decided
   since: if Citadel itself stops, or the workspace cannot be reached, the block ends after
   **ten minutes**.
8. **VPN through our TURN relays when nothing else connects.** **No by default; an admin may
   allow it, counted against the relay allowance.** On a hosted workspace only relays known to be
   ours carry it, never Cloudflare's (17, decision 8).
9. **Terms.** **Bump the platform terms to version 5 in the same release**, as version 4 did for
   volunteer relaying.
10. **What an exit records.** **Byte counts per member only; no destinations** unless
    connection records are on. Decided since: the exit's operator sets the default, each member
    can turn them on or off for their own connections, and all of it is in this release
    ([19](19-connection-records.md)).
11. **WebTransport datagrams.** **First, ahead of everything else. They replace the current path
    for unreliable traffic: on by default, with a fallback, once the measurements pass.** The
    recommendation had been a follow-up track. Since 2026-12-25 Chromium is left out: it gets no
    WebTransport until it offers post-quantum key exchange there. Safari and Firefox keep it.
12. **Small defaults.** **A Performance setting under Advanced; a VPN row in the tray after the
    network row that is in flight lands.**

## What changed while this was written

The owner added directions during planning, and decisions after it. All are folded in:

- every node has a role, exchanged on every connection, client-server and peer alike;
- the admin controls what the workspace server advertises, and that is the only admin control;
- peers choose their own role toward each other;
- prefer what exists; every new component is listed with its reason in 02-pipelines.md;
- the three-pipeline shape above, with the I/O profiles hidden inside `get_from_os()`;
- VPN relaying is the existing relaying plus one drop check;
- IPv6 is an upgrade to IPv4 everywhere: start on what works, then move up ([18](18-ipv6.md));
- the order a client-server connection tries for datagrams is kept
  ([15](15-webtransport-datagrams.md), section 15.5);
- with Citadel itself stopped, the kill switch holds for ten minutes
  ([12](12-robustness.md), section 12.3);
- during a call the address family changes only when the link must be replaced anyway
  ([18](18-ipv6.md), section 18.4);
- on a hosted workspace an admin may allow VPN through relays in this release, on relays known to
  be ours only ([08](08-relay-and-paths.md), section 8.3);
- connection records are in this release, by the operator's default and each member's own choice
  ([19](19-connection-records.md));
- a block held because the workspace cannot be reached ends after ten minutes
  ([21](21-without-the-workspace-server.md));
- everything goes through the VPN except a bypass list, whose built-in entry is the local
  network ([22](22-bypass-list.md));
- with the kill switch on, only the person, a pause and the ten-minute limit lift a block
  ([24](24-when-blocking-lifts.md)).

What that removed from earlier drafts is listed at the end of [02-pipelines.md](02-pipelines.md).

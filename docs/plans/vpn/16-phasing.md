# 16. Phasing

Effort is in agent-days: one coding lane for one day. Ranges, because the OS work depends on real
machines and hand checks more than on typing.

## 16.1 Phases

| Phase | What ships | Agent-days | Risk |
|---|---|---|---|
| **First. WebTransport datagrams** | the datagram socket in the SDK, browser and native; the edge as a keyless datagram relay; measured on every engine; then on by default with a fallback. Chromium waits until it offers post-quantum key exchange in WebTransport ([15](15-webtransport-datagrams.md), section 15.7) | about 16 | medium |
| **With it. IPv6 as an upgrade** | the one policy, the client-server upgrade on the migration that exists, the punching order, a pair's move and its way back, a direct stage per family ([18](18-ipv6.md)) | about 12 | medium |
| **0. Proofs** | nothing; three measurements that fix the numbers | 6 | low |
| **1. The tunnel** | macOS and Linux clients, a Linux exit, the direct path and one relay hop, VPN through the workspace's relays where its admin allows, leak protection, the settings | about 118 (104 to 131) | high: OS integration |
| **2. Reach** | Windows; the fallback for networks without UDP; the tray row; the relay system's chains and split paths | about 44, in separate tracks, and two options the owner has yet to choose | medium to high |
| **3. Everywhere** | peers as exits on macOS and Windows; phones; exits we operate | 60 and up | high, partly unknown |

The order is the owner's, decided on 2026-12-24: WebTransport datagrams were a phase-2 track in
this plan as written, and now go first. Everything is delivered through one integration pull
request, 564, behind the `vpn` feature.

## 16.2 Phase 0: proofs (about a week, two lanes)

| Proof | Answers | Days |
|---|---|---|
| A tun-rs device on Linux and macOS, driven by both profiles, with the conformance suite; and an unprivileged process opening a persistent device by name with offload on | does the crate behave as its documentation says on our targets; can an exit have offload without a capability; the toolchain floor | 2 |
| 1280-byte packets through the datagram channel, client-server and peer, direct and through a volunteer | the real budget, the share that fragments, the throughput ceiling; fixes the targets of [05](05-os-packets.md) | 2 |
| A launch daemon registered with `SMAppService`, passing a utun descriptor to an unprivileged process, in a notarised build | decision 5 is buildable as recommended | 2 |

Exit: three written results. If the second shows the ceiling far below the targets, the targets
change before phase 1 is sized, not after.

## 16.3 Phase 1: the tunnel

| Lane | Work | Days |
|---|---|---|
| **A. SDK vocabulary and forwarding** | the tag and its delivery; the class, and its gate where VPN datagrams are sent; the drop check in both forwarders and its setting; `Hello` with the setting, bodies and re-send; the lane on client-server connections; the unlimited limit value; the datagram channel after a heal; the egress scope; the two stale relay lines | 14 |
| **B. The pipelines** | the pure crate with its property tests; `read` and `exec`; `get_from_os` on tun-rs with both profiles and Linux offload; conformance | 12 |
| **C. The client's OS** | the helper core, journal, validation and fuzzing; macOS daemon, `pf`, DNS, route watch; Linux service, `nftables`, resolver, polkit; packaging for the app bundle and the `.deb` (the AppImage is open: [06](06-client-os.md), section 6.7) | 14 |
| **D. The exit and the workspace** | the rule renderer and exit `Plan`; the kernel's policy, list and signature; the permission; the unattended start-up file; the agent's messages, settings and own-server address cache | 12 |
| **E. UI** | Settings → VPN with every state; the path card; the Volunteer row and limits; the admin card; consent dialogs; terms 5; the what's-new slide | 8 |
| **F. Proof** | namespaces, leaks, chaos, negative controls; the flag's CI legs and scans; the macOS runner job; the run on our relay hosts with benchmarks; the security review and its fixes | 13 |
| **Since.** Relays on a hosted workspace | whose relay a route is on, said by the end that allocated it; the gate that reads it; a route that fell to a third party's relay made again on ours; the hosted TURN rule; the wording | about 5, an estimate |
| **Since.** Found while the lanes built | what is listed under that heading below: a volunteer's word, the wait for its leg, the heal by target with its guards, `read` waiting for room, an exit's byte counts, one value behind the word and the `Hello` bit, and the limit on blocking without the workspace | about 5, an estimate |
| **Since.** A member's node as an advertised server | the five pieces under "Whom an exit serves" below | 3 to 4, an estimate |
| **Since.** Connection records | the owner's rulings of 2026-12-25: in this release; then the operator's default with each member's override, the switches in the page, the notifications, and the account a node tells ([19](19-connection-records.md)). Sized by lane in [20](20-connection-records-in-use.md), section 20.6 | about 20, an estimate |
| **Since.** The bypass list | the owner's decision of 2026-12-25: everything goes through the VPN except a list, whose built-in entry is the local network ([22](22-bypass-list.md)). Sized by lane in [23](23-bypass-list-in-use.md), section 23.5 | about 10.5 |
| | | **about 118** |

**Order.** Day one, before any lane codes: the agent's four message shapes, the `Hello` body, the
frame kinds and the `Plan` format are written down as types with tests, so E and C can build
against them while A and B fill them in. F starts on day one with the pure tests. The same goes
for two shapes this list first left out, which the UI cannot be wired without: the volunteer
settings' VPN relay bit and limits, and the workspace's advertise policy with its permission.
Until a shape exists, its control is not mounted in the page: a switch that saves nothing is
never shown. Connection records are built the same way, shapes first
([20](20-connection-records-in-use.md), section 20.7).

**The self-hosted server as an exit** ([07](07-exit.md), section 7.8: the owner's "straight to
the server") is in this release. The lane that builds the server's list builds it next, on the
exit table and meter an unattended node uses: one implementation of an exit, not two. Three
things land together on the server's side of the exchange: its `Hello` says `server`, with its
offer, to members who hold *Use VPN* and to no one else; the offer and the list travel in one
body; and an ask from anyone else is refused with a reason, never left unanswered.

**VPN through relays on a hosted workspace** is in this release too: the owner's decision of
2026-12-25, where this plan had placed it in phase 2. Only relays known to be ours carry it
([08](08-relay-and-paths.md), section 8.3). Three lanes share it. The SDK lane that builds the
datagram pair builds the client's class gate first, then the statement of whose relay a route is
on, the gate that reads it, and the making-again of a route that fell to a third party's relay.
The lane that builds the server's list opens the TURN rule on a hosted server and has a
self-hosted server rank all its own relays as its own. The UI lane words the switch for each kind
of server.

**Whom an exit serves** ([07](07-exit.md), section 7.10) is in this release, with the lane that
builds the server as an exit, after it. It reuses the streams that lane makes endable for the
server's own live check. This plan first sized it as the question alone. A member's node could
not be advertised at all as first built, so it is five pieces, in this order:

1. An exit's `Hello` carries its offer, and `server` is said per connection: to the workspace
   server always, to a peer only once that peer may use it
   ([03](03-roles-and-capabilities.md), section 3.4). Until then the server has no member to list.
2. The client checks a listed entry before using it: the identity the key exchange proved, and
   the node's own offer (checks 4 and 5). The check existed as a function nothing called.
3. The accounts an exit names and the server's verdicts, in the two `Hello` bodies.
4. A start-up file can say its audience is the workspace, and such an exit accepts a peer on
   the server's yes.
5. The agent reads a peer's own `Hello`, so a person who shares their connection is listed.

**Found while the lanes built, and in this release.** Five things this plan had wrong or had left
open, each with its owner:

- A volunteer's own word on whether it relays VPN; a VPN frame waiting for a volunteer's leg;
  and the heal for any route that refuses VPN while one that would carry it is at hand, with
  its guards ([08](08-relay-and-paths.md), sections 8.1 to 8.3). The SDK lane that builds the
  datagram pair.
- `read` waiting for room before it takes the next packet from the device
  ([04](04-data-path.md), section 4.8). Both ends of that were built and the pipeline between
  them never waited. The lane that owns the pipelines.
- What an exit records ([07](07-exit.md), section 7.7): the plan never said where a count goes.
  The lane that builds the server as an exit; an unattended exit gets it through the same `exec`.
- One value behind a volunteer's word and its `Hello` bit, and the test that holds them equal
  ([03](03-roles-and-capabilities.md), section 3.1). The lane that owns the agent's `Hello`.
- A limit on blocking when the workspace cannot be reached
  ([21](21-without-the-workspace-server.md), section 21.3). The plan had the block last as long
  as the reconnect, which has no ten-minute bound. The lane that builds the server as an exit.
- What lifts a block ([24](24-when-blocking-lifts.md)). The plan let several endings of a
  tunnel turn the VPN off, which lifted the block for reasons nobody chose. The same lane
  writes the one function; the helper lane the hold.

**Critical path.** Lane C and lane F, not the SDK. The helper has to exist on real machines before
the leak suite can pass, and the first-run approval on macOS is checked by hand.

**With four lanes: about four weeks.** It was about three when phase 1 was 73 agent-days.

### What phase 1 must show before the flag is turned on in a release

1. The leak suite green on Linux and macOS, every negative control shown red once.
2. The kill-between-steps test green on both.
3. The proof on our relay hosts run and removed, with a clean before-and-after comparison.
4. The `Balanced` client figures and one exit figure of [05](05-os-packets.md) met.
5. Both feature states green in CI, with the artefact scans.
6. The helper reviewed by someone who did not write it.
7. First-run approval walked through on a clean macOS user and a clean Linux user.
8. The terms text and consent wording agreed.
9. No VPN datagram leaves on a path the policy closed, or on a relay not known to be ours: the
   sender's check green on a TURN route, toward the server's relay, on a pair, and on a route
   through Cloudflare's relay with the admin's switch on; each shown red once
   ([08](08-relay-and-paths.md), section 8.3).
10. Before the hosted server's build turns the feature on: its advertised list is refreshed
    before it expires when no member connects or speaks for a day, by something its host really
    fires.
11. The kill switch proved in CI with everything through the VPN: no ending of a tunnel leaks,
    and only the person, a pause and the limit lift the block
    ([24](24-when-blocking-lifts.md), section 24.7).
12. The run on a real desktop of that section done and recorded, on a machine the owner agreed
    to: a real sleep and wake, a real change of network, the first-run approval. No automated
    test covers those three.
13. **Blocker.** `vpn_workspace_exit_restart_end_to_end.rs` passes. After a workspace server
    restart the member's tunnel stays at Reconnecting; the VPN is not released until this passes.

Item 10 is in this release, with the lane that builds the server's list unless the lead moves
it: the hosted server's build turns the feature on for advertising, as [09](09-build-flag.md)
says, once that refresh exists. So a hosted workspace can advertise the Linux exits its members
run (decision 3). A server built without the feature says so of itself, and its pages say that
instead of inviting an admin to add a server ([10](10-ui-ux.md), section 10.9).

### What phase 1 does not include

Windows. The fallback for networks where no datagram path forms at all. Chains of relays, and a
separate return path. Peers as exits.
Phones. The tray row. Exits we operate. Per-app splitting.

## 16.4 Does it fit the next release?

The request was "for the next release". Stated plainly: a tunnel with a privileged helper, leak
protection, crash-safe clean-up and a review was about three weeks with four lanes when this was
put, and is about four now. Releases here have been days apart.

Three ways to square that. Decision 1; the owner chose A.

| Option | The next release has | Judgement |
|---|---|---|
| **A. Merge behind the flag; release when the gates pass** (recommended) | everything else that is ready; VPN joins the first release after its gates pass | nothing waits on VPN, and VPN never ships half-safe. It fits the one-release rule: one batch, and VPN is in it when it is ready |
| B. Hold the next release for phase 1 | the whole tunnel | weeks without a release for everything else |
| C. Ship a thinner tunnel sooner: no kill switch, no leak rules, Linux only | a tunnel that leaks when it drops | not recommended. The first impression of a VPN that leaks is the one people keep |

Under A the parts with no privileges land early and are useful by themselves: the roles in
`Hello`, the drop check, the Volunteer row, the admin card. They ship dark, proving the wire
changes on real connections before any device is opened.

## 16.5 Phase 2, in tracks

| Track | Work | Days | Needs |
|---|---|---|---|
| Windows | the service, Wintun, filtering-platform rules, MSI component, the runner job | 14 | signed binaries (decision 6) |
| Networks without UDP | the bounded fallback lane, for a network where no datagram path forms at all. Where an admin allows relays, a TURN relay over TLS already carries VPN in this release. With the lane, a self-hosted server's own relay may carry VPN where its admin allows; the server's check then has to read the lane's form of a VPN frame too | 6 | |
| Tray | the VPN row on macOS | 2 | the network row that is in flight, landed |
| WebTransport datagrams | the datagram socket in the SDK, browser and native; measurement first | 8 | **moved first** by decision 11 |
| The edge as a datagram relay | relaying between two members' sessions | 8 | **moved first**, with the track above |
| Relay chains | extension A of [08](08-relay-and-paths.md) | 12 | a design in the relay system's own document |
| A route per direction | extension B | 8 | the same |
| Performance | offload defaults, more than one device queue on busy exits | 4 | phase 1's benchmark results |
| A tunnel that outlasts its workspace server: healing for longer | a lost server link is healed for about a minute today, though the server holds the session for five. Healing for the five keeps every peer connection, tunnels included, through a server that is out of reach and still running. Not through a restart, which refuses the session at once. One policy value; it changes how long every session shows "Reconnecting", so it is a session decision, not a VPN one | about half a day | the owner's decision ([21](21-without-the-workspace-server.md), section 21.6) |
| A tunnel that outlasts its workspace server: a peer connection that outlives its session | the only thing that survives a server restart. SDK core work: the session owns its peer connections, their keys and their teardown. It changes what signing out and removing a member mean for a live pair, so it needs a security review | 10 to 15, an estimate | the owner's decision; a design in the SDK's own document |

Chains, a route per direction and the two transport tracks are relay-system and transport work.
VPN gains from them without changing.

## 16.6 Phase 3

| Work | Why later |
|---|---|
| Peers as exits on macOS and Windows | needs a `Serve` that translates addresses without the Linux kernel; the consent and abuse questions of decision 4 come first |
| Phones | needs native apps and the platform trait designed before any mobile code; `get_from_os` already takes a descriptor |
| Exits we operate for hosted workspaces | needs sign-in per workspace for a shared node, metering, pricing and an abuse process (decision 3) |
| Per-app splitting | a different mechanism on each OS |

## 16.7 How the work is delivered

- One integration branch and one pull request for the effort; lanes deliver branches and are
  folded locally; one CI tier per batch.
- The SDK, the agent and the UI are folders of this repository, so a wire change and both its ends
  are one commit.
- Every lock file that reaches the SDK moves in the commit that adds tun-rs.
- The committed WebAssembly packages are rebuilt in the change that touches the agent's types.
- The terms version moves in the release that turns the flag on, not before.
- Builds are capped at four jobs per lane, and full suites run once, as the final gate.

## 16.8 Risks worth naming

| Risk | Likelihood | If it happens | Hedge |
|---|---|---|---|
| The datagram path's ceiling is well under the targets | medium | lower targets, or SDK speed work first | phase 0 measures it before anything is built |
| macOS approval flow confuses people | medium | support load, abandoned switch | the step is in our own row with the system's wording; a hand check on a clean user |
| A leak found after release | low after the suite, never zero | trust | the suite, the controls, and the flag: the feature can be turned off in a release without a revert |
| The lane on client-server connections disturbs sign-in | low | broken connects | the version gate; the existing suites on every route |
| An exit attracts abuse | high over time for any public exit | complaints to its operator | defaults of [07](07-exit.md); named audiences; decision 10 |
| The helper drifts from the agent after an update | medium | the switch refuses | the version greeting and one "Update" action |
| tun-rs changes under us | low | a pinned lock and one small crate around it | the conformance suite is ours, not theirs |

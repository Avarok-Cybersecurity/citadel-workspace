# 13. Testing

Test-driven: each pure transform's tests are written before it. The pyramid is wide at the bottom
because the design puts the logic there.

## 13.1 The pure transforms

Real logic, real inputs, no doubles. Property tests where a law exists.

| Transform | What is proved |
|---|---|
| `outbound` | every packet becomes one frame or the fewest equal fragments for any budget; nothing larger than the budget is ever produced; an excluded network never yields a frame |
| `inbound` | any interleaving, duplication and loss of fragments yields each packet at most once and never a wrong one; bounds hold; a malformed frame is discarded, not a panic |
| `opening` | lost, repeated and reordered asks and grants converge; a refusal carries its reason; an account gets the same address again within a day |
| `admit` | a source that is not the sender's own address is dropped; every blocked range and port is blocked; link-local and the metadata addresses are refused whatever the operator opened; the IPv6 address is exactly prefix plus account id |
| `owner_of` | a response goes to the account that holds its destination address, or nowhere |
| `count` | totals are exact; unlimited never drops; a finite limit drops only what is over |
| `plan` | all traffic, chosen networks, the bypass list and what wins over it ([22](22-bypass-list.md), section 22.5), every overlap case; the `Plan` for the same input is always the same; restoring a `Plan` undoes exactly its steps in reverse |
| `ruleset` | golden files; the firewall's own checker parses every rendered file; no input string appears in the output unless it is a validated number or address |
| `choose` | pin, last worked, measured, admin order; an unmeasured server is never ranked as measured |
| the list check | wrong key, lower serial, expired, identity mismatch, digest mismatch: each refused for its own reason |
| `forwards` | four cases, and that is all of them |

**Conformance of the two I/O ends.** One suite, run against the in-memory `PacketSource` and
`PacketSink` and against a real device in a network namespace. Any future implementation (a
phone's descriptor, the Windows pipe) must pass it.

## 13.2 The SDK changes

| Change | Test |
|---|---|
| `Hello` with the VPN setting | an old peer reads the rest of the frame; a new peer reads `off` from an old one |
| `Hello` sent again | watchers see the change; the stored one is replaced |
| The lane on client-server connections | an end below the version gate never receives a lane frame; the existing client-server suites still hold on every route |
| The tag | a tagged datagram reaches `get_vpn_packets` and nothing else; an untagged one never does |
| The drop check | a volunteer with its setting on and off; the server's proxy dropping and counting a tagged packet on either receive port, whatever was saved; both ends learn a volunteer's setting from its own word |
| VPN on a volunteer's route | every VPN payload reaches the volunteer in a tagged frame of the route's own tunnel, none inside the inner connection; with VPN relay off it is dropped and counted while chat on the same route arrives; a tagged packet sent inside the inner connection, and an untagged one sent on the VPN channel, are dropped by the receiver; the volunteer turning VPN relay off mid-tunnel closes both ends' gates with a reason, and back on reopens them on the same tunnel; with the ordinary limits spent VPN still crosses, and VPN at its limit sheds no chat; a frame of the agreed size crosses and one byte more is refused; no word, an older volunteer and a build without the feature all read as off; a burst larger than the leg takes at once all arrives, in order, and nothing of the route's own is lost meanwhile |
| The volunteer's word and its `Hello` | for every setting the word and the advertised bit agree; a build without the feature says neither; nothing that sends a packet or chooses a route reads the bit |
| The class gate where VPN arrives | a tagged datagram that arrives on a pair, a TURN route or through the server while this end's gate closes that path is dropped and counted; on an open path it is delivered |
| The class gate where VPN is sent | a VPN datagram is refused, typed and unsent, on a TURN route, toward the server's relay and on a pair, when that path's rule lacks the class; it is sent when the rule has it; a route move changes the answer on the next packet; a connection with no stamped plan carries VPN on a direct route and nowhere else |
| Where the class is placed | direct and volunteer paths always; the admin's switch puts it on TURN on either kind of server; nothing puts it on the server's own relay, hosted or not; a denied class stays denied; a server built without the feature places it nowhere |
| Whose relay a route is on | with the switch on, a route on Cloudflare's relay refuses VPN at both ends; so does a relay the other end did not speak for, and a route with an older end that says nothing; a route on one of our relays carries it with the switch on and refuses with it off; a self-hosted server ranks all its own relays as its own |
| A route made again where VPN can cross | our relays unreachable when the route is made and reachable later: a connection that wants VPN moves onto one of ours without dropping and VPN resumes; one that wants none is left where it is; the tries back off, and stop when the want is withdrawn. A route whose volunteer does not relay VPN is made again on our relay where the switch allows, and otherwise through a volunteer who does; after a try on our relay fails, the next takes that volunteer. A connection on a relay the admin's switch keeps VPN from moves to the route through a volunteer who relays it, and stays where it is when there is none. With VPN wanted and carried, a better-measuring route that would refuse it is not taken, and is once nothing wants VPN. A pinned route is not moved, and the reason says so |
| The unlimited limit value | old stored limits still load; the bucket is skipped, not set to a large number |
| What an exit records | a packet the limit passed is counted once, with the limit's own length; a refused one and one over the limit are not; a day with traffic followed by a silent day still gets its lines; a clean stop writes the unfinished day; each day is written once; the line holds a day, an account and a total, and nothing else |
| Connection records | every row of [20](20-connection-records-in-use.md), section 20.5, with its controls |
| Whom an exit serves | a holder is granted and a non-holder refused; a permission removed ends the stream at once, on the server and on a member's exit whose link to the server is up; a server that holds the link and leaves two namings unanswered ends the stream with the reason that says so, and a new ask is refused the same way; a node that is not advertised is told so, learns nothing about any account, and serves nobody; the accounts an exit names are in its `Hello` to the server and in no `Hello` to a peer; a list over the cap is refused whole; a `Workspace` exit accepts a peer on the server's yes and no other; a `Named` offer lists nobody, and its digest is the same before and after a person is added |
| A tunnel after its workspace server is lost | the server killed and started again within the limit: the agent's reconnect restores the session, the tunnel through a member's exit is opened again with no action, and with the kill switch on nothing leaves outside it meanwhile. Left down: ten minutes after the block began the tunnel goes off, the rules are gone, the internet returns and the state says why; the same while the agent's reconnect is still going on. The first minute, while the link is healed, is not counted, and the tunnel carries through it. A session that really returns clears the deadline, and a second loss gets a full limit of its own. An agent that gives up on the session first leaves the block in place until the limit. A deadline that passed while the timer stood still is honoured when the session returns. With the kill switch off the tunnel is opened again however long the server was away. A block that began earlier for another reason gets its full ten minutes from the workspace's loss. Once the session is back and the exit is not, the deadline no longer ends the block, an attended tunnel stops after ten minutes with its reason, and one left blocked tries again by itself when its connection to the exit returns. An unattended client opens its tunnel again after the limit and its log says so at both moments, and it goes on trying for an exit it cannot reach; an attended one stays off ([21](21-without-the-workspace-server.md)) |
| A listed server is checked before use | a node whose proven identity is not the entry's, whose own `Hello` does not say `server`, or whose offer differs from the entry's digest is refused, each for its own reason; a node that matches is used |
| A role is per connection | an exit says `server`, with its offer, to its workspace server and to a peer that may use it, and `off` to every other peer; a peer whose own `Hello` says `server` with an offer is listed under people, and no other is |
| `read` waits for room | with the link not draining, `read` takes no further packet from the device, and takes again when room returns; `exec` never waits on one client |
| Datagrams after a heal | the client-server datagram channel carries packets again after the link is cut and healed |
| Egress scope | a bound socket leaves by the physical interface while a default route points elsewhere |
| IPv6 as an upgrade | the tests of [18](18-ipv6.md), section 18.6, with their negative controls |

## 13.3 Network namespaces, in CI only

Linux runners; nothing runs in Docker on a developer's machine. Each namespace runs the real
binaries: the agent from a start-up file, the helper, the native workspace server.

| Topology | Proves |
|---|---|
| client · exit · "internet" (a web server, a resolver, an echo) | the tunnel end to end: TCP, UDP, ICMP, IPv4 and IPv6, DNS through the granted resolver |
| the same with the workspace server as the exit | the straight-to-server path |
| client · relay · exit | one relay hop; then VPN relay turned off mid-transfer: both gates close with the reason. With a second volunteer who relays VPN, the route is made again through it and the transfer resumes; pinned, it stays and says so; with nowhere to go, it stays closed and says why |
| client behind NAT | a hole-punched direct path |
| a 1300-byte link in the middle | fragments, and connections that still complete |
| 2% loss, 50 ms, reordering | the transfer completes; retransmissions are counted |
| two clients, one exit | no cross-talk: each receives only its own responses; a forged source is dropped |
| an exit with IPv4 only | the client's IPv6 is refused locally and nothing leaves |

## 13.4 Leak tests

In the client's namespace, the "physical" interface is captured for the whole test while canary
traffic runs: IPv4, IPv6, DNS to a canary resolver, a UDP probe sent from the physical address the
way a browser's WebRTC does.

Allowed on the physical interface: the agent's own servers, address configuration, and the local
network when that option is on. **Anything else fails the test**, in each of these moments:

1. steady state;
2. while connecting;
3. the user turns it off;
4. the agent is killed;
5. the helper is killed;
6. the link is cut and returns;
7. a second network appears and becomes the default;
8. sleep and wake, simulated by link down and up;
9. the exit stops answering;
10. fail-over to another exit;
11. a new `Plan` over a running tunnel, after a setting changed;
12. the agent returns to a helper that is holding;
13. the workspace server is lost and returns within the limit, with a tunnel through a member's
    exit.

Moments 10 to 13 run with the kill switch on: the rules must never be off between two tunnels.
The kill switch has a proof of its own over every ending of a tunnel
([24](24-when-blocking-lifts.md), section 24.7).

## 13.5 Chaos

- Kill the helper between **every** pair of `Plan` steps, on each OS, then check routes, DNS and
  rules against a snapshot taken before.
- Kill the helper between every pair of steps of a `Plan` applied over a hold: the block is still
  there at the next start. At the engine's port, where a step can be made to fail, fail each step
  of a `Plan` applied over a hold and over a running tunnel: the block is still there.
- Make each undo fail in turn, after "off", after a hold runs out and after a first start fails:
  the rules are off, the journal is kept, the greeting names what is stuck, and the next try
  clears it. Remove each undo's target first: the undo counts as done.
- Make the removal of the rules fail, then start the helper afresh over the same journal with
  nothing in the kernel, as after a restart: it holds nothing, and the journal clears. The same
  for a first start that failed under the kill switch and could not be undone: it is not held.
- Greet a holding helper a hundred times, and once in another version: the end of the hold does
  not move, and a stop from that other version lifts it. Ask it for the block again: the end
  does not move either. Report the session back: the clock ends. Restart it with the machine
  set to restore: it blocks for the whole limit; restart it during a hold: the time left
  stands.
- Stop the agent with its connection open; kill it; bring each back after the helper lifted;
  turn the block off with the agent stopped; try that as a second user. These are the five
  proofs of [24](24-when-blocking-lifts.md), section 24.7, and they run in the namespace job.
- Kill the agent mid-transfer with the kill switch on, then off.
- Restart the exit; restart the workspace server; restart the relay.
- Flip a relay's VPN relay setting ten times a second for a minute.
- Send `ask` floods, oversized frames, fragments that never complete, frames from an account
  that was refused.
- Slow processor and fast processor: the timing-sensitive tests run under both, because a
  flake is a defect, not noise.

## 13.6 Each OS

| OS | Runner | What runs |
|---|---|---|
| Linux | GitHub's | everything above |
| macOS | GitHub's, as root | the helper opens a real utun; the conformance suite; one tunnel to an exit in a Linux job's place, over loopback; the kill-between-steps test; DNS and `pf` restored |
| Windows (phase 2) | GitHub's, as Administrator | the service, Wintun, the same list |
| macOS first-run approval | by hand, on a clean user, before a release | the `SMAppService` prompt cannot be driven by a script; a checklist item with a screenshot |

The helper's rule about who may call it is read from a root-owned file written at install. CI
writes one naming its own build. No test path exists in the helper.

## 13.7 UI

- Unit tests of the section against a fake agent, the way Volunteer has one.
- Every state of [10](10-ui-ux.md) section 10.4 rendered, with its sentence and its action.
- Disabled reasons: each one, with the control really disabled.
- The line under the kill switch takes its number from the view. The helper's hold and the limit
  on blocking without the workspace both read the reconnect's give-up time: a test fails if
  either is given a number of its own.
- The path card: text equivalent present; no motion at Lite, Off and reduced motion; labels not
  clipped at 320 px, asserted by geometry, not by "is visible".
- The settings harness's lists extended; mobile and accessibility gates green.

## 13.8 Negative controls

A check that cannot fail proves nothing. Each of these is shown red once, by removing the thing it
guards, and the removal is then verified reverted.

| Check | Control |
|---|---|
| DNS leak | remove the DNS block rule |
| IPv6 leak | stop capturing IPv6 |
| Kill-switch leak | turn the hold into a restore |
| Only three things lift a block | add a catch-all that lifts for an ending nobody placed |
| No gap between two tunnels | restore before a new `Plan` instead of holding |
| The hold's bound | restart its clock whenever a connection closes |
| A silent agent ends the block | give the helper no clock for an agent that stops reporting; and count from the end of the silence instead of the last report |
| A returning agent says what is true | let it show its last state without asking the helper |
| Turning off without the agent | answer "busy" while an agent holds the connection; and take the command from any user |
| Off is never a block | install the hold form when an undo fails |
| A restart ends a stuck undo | leave a start that failed unmarked, so the next start holds it |
| Forged source dropped | skip `admit` |
| VPN relay off drops | make `forwards` return true |
| VPN reaches a volunteer tagged | send a VPN datagram into the route's inner connection |
| One pair of limits a frame | charge a VPN frame to the ordinary limits as well |
| Fragment reassembly | return the first fragment as the packet |
| Crash restore | skip the journal write for DNS |
| Feature off has no VPN code | enable the feature in the "off" leg |
| The server's relay never carries VPN | let the proxy forward a tagged packet |
| VPN stays off a relay the policy closed | let the sender skip the class gate; and deliver whatever arrives tagged |
| A third party's relay never carries VPN | read a relay nobody spoke for as ours; and rank Cloudflare's relay as ours |
| A route is made again on ours | stop the loop: VPN stays closed on that connection |
| Selection does not undo the heal | let the selector take a held route that would refuse VPN |
| A pin holds | let the heal loop ask while the path is pinned |
| A tunnel comes back after its server | stop trying when the tries run out: it stays blocked for ever; and restore during the gap: a canary leaks |
| Blocking without the workspace ends | let the block last as long as the reconnect: the canary is still blocked after the limit; keep the first deadline across a real return: the second absence is cut short; lift when the agent gives up on the session: the canary leaves before the limit; and trust the timer alone: after a sleep the tunnel opens past its deadline |
| An unattended client comes back after the limit | leave it off, as an attended one is |
| With the kill switch off, the tunnel comes back after any wait | give it up at the limit |
| A block with another cause gets its full ten minutes | count from the tunnel's stop alone: a tunnel blocked for an hour goes off the moment the workspace is lost |
| A blocked tunnel comes back with its exit | leave it blocked when the connection to the exit returns |
| A burst waits for a volunteer's leg | report the sink ready always: frames are lost |
| `read` waits for room | remove the wait: it keeps taking from the device |
| The word and the advertised bit agree | take the `Hello` bit from a second reading of the record |
| Only carried bytes are counted | count before the limit |
| A silent day's counts are written | write a day only when the next packet arrives |
| A revocation reaches a member's exit | have the server say nothing when a role changes; and skip the five-minute naming |
| A listed server is checked before use | skip the check: a node with another identity is used |
| An exit's accounts go to the server alone | put them in the `Hello` to a peer |
| A role is per connection | say one set of roles on every lane |
| List signature | accept any signature |
| Peer check on the helper | connect from an unlisted binary |

## 13.9 Where it runs, and what it costs

- The pure tests: in the pre-commit tier for the crates they touch. Seconds.
- Namespaces, leaks, chaos: one CI job, Linux. Target under ten minutes.
- Benchmarks: [14](14-vps-proof-and-benchmarks.md); on GitHub's runners or our relay hosts,
  never the shared Mac runner.
- Every experiment has a fixed data size, a timeout that kills the process group, and an explicit
  clean-up.

## 13.10 The bypass list

Every row runs in the namespace job unless it says otherwise ([22](22-bypass-list.md),
[23](23-bypass-list-in-use.md)).

| What is tested | How |
|---|---|
| One matcher | generated lists and addresses: the rendered rules, the planned routes and the preview agree with the matcher, on the pure types, on the helper's fake machine and against a real kernel |
| Forms and refusals | each form becomes the prefixes it should; each refusal of section 23.2 is given for its own reason and names its limit; a regular expression, a name and a port are refused. Pure |
| *Local network* against the standard library | each prefix's first and last address and the address either side; generated addresses; `100.64.0.0/10`, `224.0.1.0/24`, `224.0.2.60` and a public address are outside it. Pure |
| What wins | a granted address, a resolver and a chosen network inside *Local network* go through the VPN. An entry inside a chosen network, an entry containing one, and *Local network* overlapping one: the chosen network goes through the VPN in each. An entry over a granted range is marked and has no effect, and has it again with another server |
| DNS comes first | a lookup on ports 53 and 853 to a bypassed address is refused; mDNS on the same network is delivered |
| A private range that is not connected | leaves by the physical default gateway; follows it when it changes; is still reachable while the kill switch blocks and nothing else leaves |
| Hostile Wi-Fi | a network that hands out public addresses, and one that announces a route for them: traffic to those addresses leaves by the tunnel or not at all, never by the physical interface, while the router and address assignment go on working |
| A public entry | leaves by the physical interface, with the machine's real address, while the tunnel is up |
| A change in place | adding and removing an entry and switching *Local network* on a running tunnel: a connection through the VPN survives, and nothing for a removed entry leaves outside in between |
| Nobody else writes it | a grant, a list and a `Hello` with one more field do not decode; an older window's save leaves the list as it was; a request from another origin is refused |
| An unattended node | each start-up error of section 23.3; `on_overlap` with both values, at start and with a tunnel up |
| The metadata addresses | through an exit whose operator opened private destinations, a packet for each address of section 23.4 goes nowhere; DNS on port 53 to a named resolver at such an address is answered and any other port is not; the exit host itself still reaches a listener at `168.63.129.16`. On the relay hosts: a client reads its own metadata address with the VPN on, off and blocked |

**Controls**, each shown red once: two rules of the order swapped; `100.64.0.0/10` added to
*Local network*; the DNS rule placed after the list; a gateway route left behind when the gateway
changes; the firewall opened before the route is removed; the metadata drop made to follow the
operator's setting.

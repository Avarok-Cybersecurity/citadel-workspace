# 6. The client's operating system

`get_from_os()` needs a device, routes, DNS settings and firewall rules. All four need root or
Administrator. The agent has neither and must not: it holds keys and decrypted messages behind a
loopback control socket. So the privileged half of `get_from_os()` is a separate, small program.

## 6.1 The helper

One Rust program for all three desktop systems. It is new, and it is the only privileged code.

| It does | It never does |
|---|---|
| opens the device and hands it over | speak the Citadel protocol or touch the network itself |
| applies a `Plan`: addresses, routes, DNS, firewall rules | run a command or path it was sent; a `Plan` is typed data, checked before use |
| writes each change to a journal **before** making it | keep any key or account data |
| watches the default route and reports changes | accept a connection from anything but the installed agent's own program, whether it runs as the agent or a person runs it by hand to turn a block off ([24](24-when-blocking-lifts.md), section 24.6) |
| undoes everything when the agent's connection closes | |
| sets up an exit, when this computer lends its line ([07](07-exit.md), section 7.13) | take rules, names or paths for it from the agent |

**The `Plan` is computed by a pure function** in the agent (`plan`, section 2.3) from the exit's
grant, the user's settings and the machine's current routes. The helper validates it again against
its own rules: tunnel addresses must be private or unique-local, routes may only point at the
tunnel device, DNS servers must be the granted ones, firewall rules may only be the fixed shapes
below, and the bypass list must be inside its bounds ([22](22-bypass-list.md), section 22.3). A
`Plan` outside those is refused whole.

**Who may talk to it.** The local socket checks the peer before reading a byte:

| OS | Channel | Peer check |
|---|---|---|
| macOS | Unix socket | the caller's code signature: our team, the agent's identifier, read from the connection's audit token; and the user it runs as, from the same token |
| Linux | Unix socket, started on demand by systemd | three things, all required: the caller had the reserved group that only the `.deb`'s agent is given, its program is that installed file, and its user is one an administrator authorised through polkit |
| Windows | named pipe | the caller's user, and that its image is the installed, signed agent |

So the check is of the program and of the user, on every system. The program is the installed
agent's whether it runs as the agent or a person started it by hand, which is how a block is
turned off when the agent does not answer ([24](24-when-blocking-lifts.md), section 24.6). The
helper keeps the user who turned the VPN on. It takes a turn-off from that user and from an
administrator, and refuses it from every other user.

**Versions.** The helper ships inside the agent's package and is replaced with it. The two greet
each other with a protocol number; on a mismatch the agent offers one action, "Update VPN support",
which re-registers the helper. The switch stays off until they agree.

Two things hold in every version, so that a block can always be seen and always be lifted. The
helper's greeting says whether it is holding a block and for how long. After one ended it also
says that it ended, which block by its number, why, and whether the person turned it off
([24](24-when-blocking-lifts.md), section 24.6). And a stop is honoured from the installed
agent whatever version it greeted with: an agent update is exactly when the helper holds, and
the new agent may speak a later version.

## 6.2 Per OS

| | macOS | Linux | Windows (phase 2) |
|---|---|---|---|
| Device | utun, opened by the helper, descriptor passed to the agent | `/dev/net/tun`, the same | Wintun adapter, owned by the helper; packets cross the pipe in batches |
| Helper runs as | a launch daemon inside the app bundle, registered with `SMAppService` | a system service, socket-activated | a system service, installed by the MSI |
| Routes | routing socket | rtnetlink | IP Helper |
| DNS | a resolver entry in the system configuration store | systemd-resolved over D-Bus, else resolvconf, else the resolver file with a journalled copy | the adapter's DNS plus a name-resolution policy rule for all names |
| Firewall | a `pf` anchor | an `nftables` table | Windows Filtering Platform filters in a dynamic session |
| First-run approval | one system prompt: allow the background item, with Touch ID or password | `.deb`: one polkit password prompt per user, none for the person who installed it. AppImage: no VPN yet (section 6.9) | none at first use: the MSI installed it elevated |
| Signing, notarisation | Developer ID and notarisation as today; **no new entitlement** | none | needs code signing turned on; Wintun's DLL and driver are signed by their vendor |

- **Why a launch daemon and not a NetworkExtension on macOS.** It uses tun-rs as asked, shares the
  Linux code path, needs no entitlement the app has never had, and no system-extension approval.
  `SMAppService` is the current way to install one; it replaces `SMJobBless`, and the app already
  requires the macOS version that has it. The daemon is signed and notarised with the bundle it
  lives in, so the release steps do not change.
  A NetworkExtension tunnel gives the system's own VPN switch and "include all networks", and is
  the only way on iOS. It is the phase-3 route, when the iOS app needs it anyway. Decision 5.
- **Wintun.** We ship the vendor's signed `wintun.dll` as a file beside the service, verify its
  signature and digest before loading, and load it by absolute path.
- **Linux without systemd-resolved.** The fallbacks are tried in order and the one used is in the
  journal, so restoring never guesses.

## 6.3 Routes: all traffic, chosen networks, and the bypass list

- **All traffic** adds two halves in each family (`0.0.0.0/1`, `128.0.0.0/1`, `::/1`,
  `8000::/1`) through the device. They win over the default route without replacing it. When the
  device closes, they are gone with it: there is no route to restore.
- **Everything except the bypass list.** What the list names is treated normally: it goes where
  the machine would send it with the VPN off. *Local network* is on it by default. The list,
  what wins over it and the routes it needs are in [22](22-bypass-list.md).
- **Only these networks** adds those networks through the device and nothing else.
- Per-app splitting is not in this plan.
- **Overlap.** The pure `plan` compares what the tunnel must carry (the networks of its granted
  addresses, its resolvers, chosen networks) with the networks the machine is on. An overlap is
  reported before anything is changed, with the two choices: continue, or stop. The bypass list
  is never part of this question, because what the tunnel must carry wins over it. An
  unattended node answers from its start-up file ([23](23-bypass-list-in-use.md), section 23.3).

## 6.4 The agent's own connections must not enter the tunnel

Otherwise the tunnel's carrier is routed into the tunnel and everything stops.

- Every socket the agent's SDK opens is **bound to the physical interface**: `IP_BOUND_IF` on
  macOS, `IP_UNICAST_IF` on Windows, `SO_BINDTODEVICE` on Linux. None needs privilege. The SDK
  creates sockets in one place (`citadel-protocol/citadel_wire/src/standard/socket_helpers.rs`)
  and a handful of others; a gate lists them and fails on a new unscoped one.
- Routing by address would be wrong here: the hosted server is reached at shared addresses, and an
  exception for those would let other sites on the same addresses bypass the tunnel.
- **Names.** With the tunnel's resolver in force and the tunnel down, the agent could not look up
  its own server to reconnect. It keeps the last addresses of its servers and relays, and asks
  only the tunnel's resolver for newer ones. While the tunnel is down it uses the kept ones.
  The physical network's resolver is asked in three cases only: before the VPN is turned on, in
  the moment until the DNS rule is in place, and while only chosen networks go through the VPN.
- **Citadel's own traffic** stays outside unless the account turns on "Send Citadel's own traffic
  through the VPN too" (`include_citadel`, off for an account that never chose). It is sealed end
  to end either way. While it is off, the people you connect to directly, for chat, files or
  calls, see your real address, and the page says so beside the VPN's switch.
- **What always stays outside** is what the tunnel runs over: the account's connection to its own
  workspace server, its connection to the VPN server, and the volunteer that carries that one.
  Every other socket the SDK opens says what it is for, and `kernel/vpn/own_traffic.rs` answers
  from that alone which side it goes. A socket nothing is known of goes through, and is logged.
- **With it on**, a connection that is not the tunnel's own is held to the tunnel's device, and
  refused while the tunnel is not up, so contacts are reached over the workspace server until it
  is. The kill switch therefore holds this traffic too. A change makes every connection that goes
  another way again. The workspace's server is asked first to keep the account's address from
  other members; an older server cannot be asked, and the page keeps its sentence and says why.
- **An app's session to another Citadel server** is the app's traffic: it goes through the VPN
  whatever is chosen for Citadel.
- **Per system.** Linux does all of this. On macOS the helper's rules let addresses out, not
  programs, so a connection cannot be held to the tunnel: the switch is shown disabled with one
  sentence, and an app's session to another server is refused (`vpn_on`) while the VPN is on.

## 6.5 No leaks while on; a kill switch when it drops

Two different things, and only the second is a setting.

**While the tunnel is up (always, not a setting):**

- only the tunnel device, loopback, the agent's bound sockets, and address-configuration traffic
  (DHCP, neighbour discovery) may leave; plus what the bypass list names;
- DNS to anything but the granted resolvers is blocked on every other interface, on a bypassed
  address too: that rule comes before the list;
- IPv6 is never left outside: if the exit has no IPv6, the client still captures it and answers
  "no route" at once, so applications fall back to IPv4 without a pause and nothing leaks.
  Bypassed IPv6 is allowed first, so the refusal does not take the local network with it;
- that also covers browsers' WebRTC, which otherwise can send from the physical interface.

**When the tunnel stops carrying and the person did not turn it off (the kill switch, on by
default):**

- the same rules stay and traffic waits. Two things lift the block and nothing else does:
  the person turns the VPN off, or pauses it for five minutes. No time ends it. Every other
  ending keeps it and says why. The whole rule is in
  [24](24-when-blocking-lifts.md);
- with the kill switch off, the rules and routes are removed and traffic flows normally;
- a first start that fails blocks nothing: the block begins when a tunnel's rules are first in
  force.

A change of server, a new `Plan` and a restart of the tunnel that fails are all "the tunnel ended
without the user turning it off". With the kill switch on, the helper passes through the hold for
each, never through a restore, so there is no moment between two tunnels when the rules are off. A
new `Plan` applied over a hold carries that hold in its journal until its own rules are in force;
a failure or a crash on the way goes back to it.

Rule shapes are fixed in the helper. On Windows the allowance for the agent is by program; on
Linux by the agent's control group where it runs as a service, otherwise by its servers' current
addresses; on macOS by those addresses.

## 6.6 Crash-safe

| What dies | What happens |
|---|---|
| The agent | the helper sees the socket close. With the kill switch on it goes on blocking; with it off it restores. Only an unattended machine can choose to restore with the kill switch on ([24](24-when-blocking-lifts.md), section 24.5) |
| The helper | the OS restarts it; on start it reads its journal. A block is put back, whatever was chosen for an agent that stops; anything else is restored |
| The machine | routes died with the device, and the firewall rules were never persistent; on start the helper does the same, by the journal, and DNS is put back before anything else |
| A half-applied `Plan` | each step was journalled first, so restore undoes exactly the steps taken, newest first |

The journal is one small file owned by root, written with a rename. A test kills the helper
between every pair of steps and checks the machine is clean afterwards ([13](13-testing.md)).

**When an undo fails, the rules follow what the person chose,** never whether the undo succeeded:

| Why the helper is undoing | The rules |
|---|---|
| The person turned the VPN off | come off, even when another undo fails |
| The agent went, and the kill switch is off | the same |
| A hold ran out | the same: the block has ended |
| A first start failed | the same: nothing was protected yet |
| Anything else with the kill switch on | stay, in their hold form: that is a hold, not a restore |

A failed undo keeps the journal, is tried again, and is named to the agent when it greets. It never
adds a block. The helper is the only thing that could lift one, so a block it cannot lift would be
for ever, and "Turn VPN off" is itself an undo. If the rules themselves are what cannot be removed,
they stay because they must, and the agent says so. An undo whose target is already gone counts as
done, which leaves only failures that trying again can clear.

**A restart is always a way out of a stuck undo.** The rules live only in the kernel: the helper
writes them, and any reference to them, nowhere that survives a restart. And a journal that is
being undone always reads as one at the next start. A stop and a start that failed mark it
before their first undo; a hold that ran out is past its limit; a tunnel without a kill switch
was never to be held. So the next start undoes it again and holds nothing. The helper puts rules
back at start only for a hold still inside its limit.

What is stuck is named exactly, because the page repeats it: the device, a route, the DNS
settings, the rules, the helper's own record, or a system tool that would not start. Only stuck
rules mean a block. A tool that never ran changed nothing, so it claims nothing about what the
machine still holds.

## 6.7 Sleep, wake and changing networks

Managed links already heal the client-server connection, and the existing supervisor already
reports it. `read` adds nothing of its own:

- the helper reports a default-route change; the agent rebinds its sockets to the new interface,
  which is what the SDK's rebind logic is for; the firewall's interface names are refreshed, and
  the bypass list's routes follow the new gateway;
- while the connection to the exit heals, the switch shows "Reconnecting", driven by the same
  `SupervisorNotification` as the reconnect row elsewhere in the app; traffic waits behind the
  rules of 6.5;
- the client's addresses are stable for a day, so connections inside the tunnel survive a heal;
- when the existing logic gives up, `read` ends, and section 3.9's fail-over runs.

**Captive portals.** On a network that needs a sign-in page, the tunnel cannot come up and the
kill switch would block the page. When the OS reports a captive or limited network (each OS has a
signal; it is read through one small trait), the UI shows "This network needs you to sign in" with
"Pause VPN for 5 minutes". The pause is timed, visible, and ends by itself.

**Another VPN.** With all traffic through ours, another VPN's traffic is carried by ours or
blocked, so the person is told when one is in use. To go on using it beside ours they add its
range to the bypass list: its own route then carries that traffic, as with our VPN off. What
makes an interface another VPN is its kind, never its addresses.

## 6.8 The browser and phones

A page cannot create a device, change a route or see another program's traffic. What "VPN in
WASM" can honestly mean:

| Idea | Verdict |
|---|---|
| The page controls the installed agent's tunnel | **Yes. This is the design.** The switch and settings are a page; the agent and helper do the work |
| The in-page agent as a `relay` | Yes, for free: the forwarder already runs in a tab, and the drop check runs there too. Relaying pauses in a background tab, as it does today |
| A service worker sending the page's own requests through the tunnel | Not worth building: it could cover only requests from our own origin, which already go to our own servers |
| A system-wide VPN from a tab or an installed web app | Impossible on every browser and phone |
| The in-page agent as a `server` | Impossible: a page has no raw sockets |

So with only the in-page agent (every phone today), the VPN section explains itself: "VPN needs
the Citadel app on a computer", the same sentence shape Volunteer Mode uses.

A phone gets a real tunnel only from a native app: `NEPacketTunnelProvider` on iOS, `VpnService`
on Android. tun-rs adopts the descriptor either gives. That waits for native shells, and for the
platform trait the owner asked to be designed before any mobile code. `get_from_os()` with
`Adopt(fd)` is already the shape they need.

## 6.9 Open: VPN from an AppImage

Removing the `.deb` turns a VPN off first. With the service stopped, the removal then undoes
whatever is left (`citadel-vpn-helper put-back`); if it cannot, the package stays and says so.

On Linux the helper answers only the agent the `.deb` installed. An AppImage's agent is refused
as "not the installed agent", and the page says that VPN needs the package.

An AppImage runs from a mount its user controls, as an ordinary program of that user, so neither
its path nor a digest of its file is enough to tell it from the user's other programs. A check
that holds needs an agent that root installed:

- a copy of the agent, owned by root and set-group-id to the reserved group, put outside the
  AppImage by one install step that an administrator approves;
- the AppImage starts that copy rather than its own, so the caller check is the one the `.deb`
  has, unchanged;
- a new version of that copy is installed only by an administrator again, or by a root service
  that checks our release signature first.

Not estimated and not scheduled.

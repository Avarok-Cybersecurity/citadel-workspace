# 22. The bypass list

The owner's decision of 2026-12-25, in the owner's words: "we should generalize which packets
are treated normally vs those that gets absorbed into the citadel protocol: we do this by making
a 'blacklist' approach, where everything gets absorbed by default, except those that are
defined."

So: **everything goes through the VPN except what matches the bypass list.** The list is one
built-in entry, *Local network*, on by default, and whatever addresses and networks the person
adds. It replaces the switch "Reach devices on my local network". Nothing has shipped, so there
is no compatibility layer: the old setting, its field and its start-up key are gone.

How it is used is in [23](23-bypass-list-in-use.md): the page, the texts, an unattended node,
what an exit never forwards, and sizes. Threats are in [11](11-security.md), rows 33 to 37, and
tests in [13](13-testing.md), section 13.10.

## 22.1 The model

| | |
|---|---|
| What the list is | *Local network*, a fixed set of private ranges (section 22.4), and the person's own entries (section 22.3) |
| What it does | a destination on the list is **treated normally**: it goes where this machine would send it with the VPN off (section 22.6). Everything else goes through the VPN |
| Where it applies | to "All traffic". With "Only these networks" nothing else was going through the VPN, so the list has nothing to act on (section 22.5) |
| Who writes it | the person, on this device, and the start-up file of an unattended node. **Never an admin, a workspace, a server or an exit:** no message from any of them has a field for an entry |
| Where it is kept | by the agent, for each account. It is not part of the settings a window saves whole. Each change is its own request, so an older window cannot bring back an entry that was removed |
| While the kill switch blocks | the list holds: what it names stays reachable, and nothing else leaves |

## 22.2 One rule type, one matcher

The pure crate holds one type for the list, one parser for an entry, and one function that
answers, for a destination, *through the VPN* or *outside*, and by which rule. Three things use
it, and nothing else decides:

| User | What it takes from it |
|---|---|
| `plan`, which works out the routes | the networks to keep out of the tunnel, and the ones the tunnel must keep |
| The helper's firewall renderer | the same networks, as one set with no overlap in it |
| The page's preview | what an entry matches, in words, and whether it is in effect |

- **One test holds all three to it.** For generated lists and generated addresses, the rendered
  rules, the planned routes and the preview give the matcher's answer. It runs on the pure
  types, on the helper's fake machine, and against a real kernel in the namespace suite.
- **The page never parses.** It sends the text, and the agent answers with the entry or the
  reason for refusing it. One hosted page serves agents of every build, so a copy of the rules
  in the page could accept what the installed agent refuses. The preview comes from the code
  that will enforce it.

## 22.3 What a person may write

| Form | Example | Becomes |
|---|---|---|
| An address | `192.168.1.20`, `fd12::20` | that one address |
| A network | `10.20.0.0/16`, `fd12:3456::/32` | that prefix |
| A range | `192.168.1.10-192.168.1.50` | the fewest prefixes that cover exactly it |
| A wildcard at the end | `192.168.*`, `10.*`, `fd00:*` | the prefix its written parts make: `192.168.0.0/16`, `10.0.0.0/8`, `fd00::/16` |

All four become prefixes. Only prefixes are kept, beside the text as the person wrote it.

**Anything else is refused,** with the accepted forms shown: a regular expression, a name, a
port, several values in one entry, a wildcard that is not at the end (`192.*.1.5`) or not a
whole part (`192.16*`), a network that does not start where its length says (`10.1.2.3/16`), a
range that runs backwards or mixes IPv4 with IPv6. The texts are in
[23](23-bypass-list-in-use.md), section 23.2.

| Limit | Value | Why |
|---|---|---|
| Entries | 32 | a list a person can read |
| Networks, after every entry has become prefixes and those another covers are dropped | 64 | one range can become 62 prefixes in IPv4 and many more in IPv6; the firewall's set and the route table stay small |
| The widest prefix | a /8 in IPv4, a /16 in IPv6 | below |
| Never accepted | loopback and the unspecified address | they never leave the machine |

A refusal names the limit that was reached, and by how much.

**How "covers everything" is decided.** No prefix that comes from a person's entry is wider
than a /8 in IPv4 or a /16 in IPv6. A network or a wildcard wider than that is refused; a range
is cut into prefixes no wider than that, and two halves are never joined into something wider.
So `0.0.0.0/0`, `::/0` and `*` are refused, and so is `0.0.0.0/1`: a /1 is one of the tunnel's
own routes, a machine cannot hold both, and half a VPN that says "on" is what this rule is for.

- **IPv4:** 64 networks of a /8 are a quarter of the address space at most.
- **IPv6:** nearly every address in use sits in a small number of /16s, so 64 entries can cover
  most of the IPv6 internet. That is the person's own choice, and the page warns on every public
  entry. The limit keeps the list from being everything; it does not keep it small.
- *Local network* is exempt: its `fc00::/7` is wider than a /16, and it is ours.

## 22.4 The *Local network* entry

**Every private range, connected or not.** The entry is defined by address, never by what a
network says about itself.

| Prefix | What it is | What uses it |
|---|---|---|
| `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | private networks | homes, offices, sites with several networks behind a router |
| `169.254.0.0/16` | link-local | self-assigned addresses; a cloud machine's own metadata address, `169.254.169.254` |
| `255.255.255.255/32` | limited broadcast | address assignment, older discovery |
| `224.0.0.0/24` | multicast that stays on the link | mDNS (`224.0.0.251`), LLMNR (`224.0.0.252`) |
| `239.0.0.0/8` | multicast kept inside a site or an organisation: private by definition, as `10.0.0.0/8` is | SSDP and WS-Discovery (`239.255.255.250`); audio and video on a local network |
| `fc00::/7` | unique local | private IPv6 |
| `fe80::/10` | link-local | every IPv6 link |
| `ff01::/16` to `ff05::/16`, and the same five under `ff1`, `ff3` and `ff7` | multicast of interface, link, realm, admin and site scope, for each kind of group that is defined | mDNS (`ff02::fb`), SSDP (`ff02::c`, `ff05::c`), neighbour discovery; a file-sync tool's `ff12::8384` |

Seven prefixes in IPv4 and twenty-two in IPv6.

**Checked against casting and discovery.** AirPlay, Chromecast, Spotify Connect and printers
find devices by mDNS. DLNA, Sonos, Roku and Chromecast's older path use SSDP. Windows uses
LLMNR and WS-Discovery. Every one of those addresses is in the table, and so is the traffic to
the device that follows, on a private network.

**Left out, and named:**

| Not in the entry | Why, and what it costs |
|---|---|
| `100.64.0.0/10` | shared address space: a carrier's, or another VPN's, never a home's. A person who runs such a tool adds it as an entry of their own |
| `224.0.1.0/24` | multicast meant to cross networks: precise time (`224.0.1.129`), service location |
| Every other multicast block, `224.0.2.0` to `238.255.255.255` | not local by definition. One game's LAN discovery (`224.0.2.60`) and building control (`224.0.23.12`) send there, and stop finding devices until the address is added |
| IPv6 multicast of organisation and global scope (`ff08`, `ff0e`) | wider than a site |
| `fec0::/10` | site-local, withdrawn long ago |
| Public addresses a network gives its devices | section 22.5: a network cannot make itself local |

**One source.** The prefixes are one constant in the pure crate, and nothing else lists them:
`plan`, the firewall's set and the preview read it. Its tests hold it to the standard library's
own predicates (private, link-local, broadcast, unique local, unicast link-local, multicast), at
each prefix's first and last address and the address either side of it, and for generated
addresses. Multicast is also held to the scope the address itself carries.

**`169.254.169.254` stays in.** A cloud machine reaches its own metadata as it does without the
VPN. The other half of that ruling is the exit's: no exit forwards to it
([23](23-bypass-list-in-use.md), section 23.4).

**What "connected or not" costs, and where it is said.** Addresses in these ranges are reached
directly on whatever network the machine is on, a café's included. A private address that is not
on that network goes to its router, which sees the address and whatever is sent in the clear.
The preview says so in one sentence. A person who wants less turns *Local network* off and adds
only their own network.

## 22.5 What wins

When two rules name the same address, the first in this list decides.

1. **What the tunnel needs:** the networks its own granted addresses are on, and the granted
   resolvers. Through the VPN, always.
2. **Networks the person chose to send:** "Only these networks". Through the VPN.
3. **The person's own entries.** Outside.
4. ***Local network*,** where it is on. Outside.
5. **Everything else.** Through the VPN. That includes a public network the link calls its own.

**With "All traffic", DNS comes before all five.** Lookups, on ports 53 and 853, leave only
through the VPN, where the system's resolvers are the granted ones. Outside it they are
refused, to a bypassed address too, so one entry cannot reopen the leak. A name only the local
router knows therefore does not resolve while the VPN is on, and the preview says that.
Discovery on its own ports (mDNS, LLMNR) follows the list.

| Case | What happens |
|---|---|
| An entry covers an address the tunnel was granted, or a resolver | rule 1 wins. The entry is kept and marked "Not in effect with {server}", with the reason, while that server is in use. With any other server it is in effect again. Nothing is asked: the overlap question ([06](06-client-os.md), section 6.3) is about the network the machine is on, never about the list |
| An entry covers a range another person's server grants | the same. The entry belongs to the account and the range to that server, so the mark comes and goes with the server |
| An entry covers the address the tunnel's own connection goes to, an exit's or a relay's | nothing changes for the tunnel: that connection is the agent's own and never used the VPN ([06](06-client-os.md), section 6.4). Other programs' traffic to that address goes direct, as for any entry |
| An entry is inside a chosen network | rule 2 wins: those addresses go through the VPN |
| An entry contains a chosen network | the chosen network goes through the VPN. The rest goes directly, as everything outside the chosen networks does |
| *Local network* overlaps a chosen network | the chosen network goes through the VPN |
| An entry is inside *Local network* | accepted. It matters when *Local network* is off |
| The network the machine is on overlaps what rule 1 or 2 names | the overlap question, before anything changes |

**With "Only these networks"** the chosen networks go through the VPN and nothing else is
touched, so the list has nothing to act on, and the agent gives `plan` none of it. The page
shows one sentence in its place and keeps the entries for "All traffic". An unattended node's
file must not name any ([23](23-bypass-list-in-use.md), section 23.3).

**Hostile Wi-Fi.** Only the ranges of section 22.4 and the person's own entries bypass. A
network can call any range its own: it can hand out public addresses, or announce routes for
them. None of that adds to the list. Those addresses stay in the VPN: the helper gives the
tunnel routes that beat the network's, and the firewall refuses them outside it. What the
machine needs to stay on the link (its router, address assignment, neighbour discovery) is
allowed as it always is.

A home network that gives its devices public IPv6 addresses is the same case. Those addresses
go through the VPN, and the devices are still reached by their private and link-local ones. The
page says so when the machine is on such a network.

## 22.6 Where bypassed traffic goes

**Where this machine would send it with the VPN off.**

| The destination is | It goes |
|---|---|
| On a network the machine is connected to | directly |
| In a private range that is not connected, or in an entry of the person's | to the machine's own default gateway. When the gateway changes, this follows |
| Covered by a route the machine already has: a static route, another VPN's | by that route |
| Link-local, multicast or broadcast | on the link, never to a gateway |

What that asks of the helper, which found each of these:

| Rule | Why |
|---|---|
| The helper works the routes out from the list and the machine's live table. They are not steps of a `Plan` | a step that fails undoes the connection, and these change with the network |
| A route the machine already has for the same network is left alone | macOS cannot hold two routes for one network |
| Only what can be routed gets a gateway route: the three private ranges, `fc00::/7`, and the person's unicast entries | a gateway means nothing for link-local or multicast |
| An IPv6 gateway keeps its zone | it is a link-local address, and means nothing without its interface |
| Bypass routes go in before the tunnel's, and the tunnel's own networks and resolvers get routes of their own | a gateway's address is never looked up through the tunnel, and rule 1 holds against a wider bypass route |
| They are journalled like every change, replaced when the gateway changes, and taken out on a hold and on an undo | unlike the tunnel's routes they do not vanish with the device |
| With an exit that has no IPv6, bypassed IPv6 is allowed before the rest is refused | otherwise the refusal takes the local network with it |
| The firewall carries the list as one set, not as steps; `Plan::check` bounds it, and the helper checks again | the bounds of section 22.3 are the helper's too |

**While blocked.** The firewall goes on allowing what the list names and refusing the rest.
While the device is there, the helper's routes stay. On a hold the device is gone and its routes
with it: the machine's own default route carries bypassed traffic, and the helper's routes come
off.

**A change applies at once,** to a running tunnel, in place: the firewall's set and the routes
change, and the device, its addresses and connections through the VPN stay. When an entry is
removed the firewall changes first and the routes follow, so traffic caught between the two is
refused, never sent outside. A connection to an address that just changed sides ends.

# 11. Security

## 11.1 What is protected, and from whom

| Asset | Must hold |
|---|---|
| The content of traffic between client and exit | only those two can read or alter it |
| Where the client's traffic goes | known to the exit it chose, and to nobody on the way |
| The client's real address | not shown to the sites it visits |
| The machine's routing, DNS and firewall | changed only as the user asked, and always put back |
| Root on the client | never reachable through the helper |
| The exit's own machine and network | not reachable through the tunnel |
| A relay owner's connection | carries only what they agreed to carry |

Trust placed deliberately: the exit sees destinations, as any VPN server does. The workspace's
admins choose which servers are advertised. A person chooses which people to trust as servers.

## 11.2 Threats and answers

| # | Threat | Answer | What remains |
|---|---|---|---|
| 1 | **A relay reads or alters traffic** | it forwards frames of a connection sealed between client and exit; alteration fails authentication; replays hit the window | it sees both account ids, sizes and timing, and can drop or delay. Dropping is a failed path, which fails over |
| 2 | **An exit watches or alters traffic** | consent text says what an exit sees; its stated record policy is shown before use; its identity is proved by the key exchange and named in the signed list | inherent: an exit sees destinations and can alter traffic that is not HTTPS |
| 3 | **A workspace server advertises a hostile VPN server** | the list is the admins' signed statement; one consent per workspace says the admins choose; a server added to the list later is announced once, "Your workspace added a VPN server", before it is ever picked | an admin is trusted with this, as with membership |
| 4 | **A forged role** | a role is said inside an authenticated session, by the node itself; the list is signed; an entry is used only if the node's proven identity and its own `Hello` match it | none found |
| 5 | **A stale role** | `Hello` is re-sent on change; the list carries a rising serial and an expiry and is refused if older than the last accepted; an exit that stopped offering answers with a refusal | seconds of packets sent to a node that just turned off; they are dropped |
| 6 | **A client abuses an exit**: spam, scans, attacks | mail port blocked; connection-rate and table caps per client; bandwidth limits; one account is stopped through the audience, which can be named people ([07](07-exit.md), section 7.6) | an exit is still an exit. Its operator answers for it, and chooses whether to keep connection records ([19](19-connection-records.md)) |
| 7 | **A client reaches into the exit's network** | private destinations blocked by default; link-local and cloud metadata addresses refused always, whatever the operator opened (threat 37); the host's own services blocked | an operator who opens private destinations has said so |
| 8 | **A client sends as another member** | a packet's source must be the address granted to the authenticated account, or it is dropped | none found |
| 9 | **Leaks**: DNS, IPv6, WebRTC, at start, stop, sleep, network change | rules of [06](06-client-os.md) section 6.5, always on while connected; the kill switch for drops; a leak suite that watches the physical interface ([13](13-testing.md)) | with the kill switch off by the user's choice, a drop sends traffic normally, and the UI says so |
| 10 | **Routes or DNS left wrong after a crash** | routes die with the device; every other change is journalled before it is made; the helper restores on start | a machine powered off mid-change is cleaned at next boot, not before |
| 11 | **Escalation through the helper** | section 11.3 | |
| 12 | **A web page from another origin drives the switch** | VPN requests are session-scoped, so the ownership gate applies, and are accepted only on a connection admitted with a listed origin, or with the tray's launch token | |
| 13 | **Another local program drives the switch** | the control socket is not a boundary against the user's own programs, by its stated design. A native notice is raised whenever the VPN turns on or off | a program running as the user can turn the VPN off. It could already read the user's files |
| 14 | **A hostile exit claims your local network's addresses** to capture local traffic | an exit can take from the bypass list only what the tunnel needs: the network of the addresses it grants, which must be private, and at most four resolvers. `plan` compares those with the networks the machine is on and asks before anything changes. No exit, server or admin can add a bypass entry or remove one: no message from them has a field for it ([22](22-bypass-list.md), section 22.1) | a person who continues past the question has chosen it |
| 15 | **A hostile exit names hostile DNS resolvers** | it already sees every destination; HTTPS protects what matters | inherent |
| 16 | **Someone watching the network links traffic to a person** by size and timing | none: no padding, no mixing | **out of scope.** This is a VPN, not an anonymity network, and the UI never says otherwise |
| 17 | **The Wintun DLL is replaced** | the vendor's signed file, digest pinned, verified before loading, loaded by absolute path from a directory only administrators can write | |
| 18 | **A dependency is hostile** | lock files, the 14-day age gate, `cargo deny`, one small crate holding tun-rs, reviewed whole | the usual residual of any dependency |
| 19 | **An exit's rule file is manipulated** | rendered by a pure function from typed policy; no text from a client or a peer reaches it; parsed by the firewall's checker before it is loaded | |
| 20 | **Floods of `ask`** | only an authenticated session can send one; one grant per account; rate-limited per account | |
| 21 | **Using an exit or relay as an amplifier** | a reply goes only to the session that asked and is never larger than a grant | |
| 22 | **VPN traffic crosses the host's services** in breach of its terms: the hosted server's own relay, or Cloudflare's TURN | no workspace server's relay has the class in this release, and its proxy drops and counts a tagged packet whatever was saved; a TURN route carries VPN only when every relay on it is known to be ours, said by the end that allocated it, and a third party's relay, an unspoken-for relay and an older end all read as closed ([08](08-relay-and-paths.md), section 8.3); the client checks before it sends anything; a test asserts each | "ours" is read from a relay's rank, so it rests on the server ranking Cloudflare's relay as a third party's, which a test pins; a route that fell to Cloudflare's stays closed to VPN until it is made again |
| 23 | **A relay owner carries more than they agreed** | the drop check, which a VPN packet cannot avoid on a volunteer's route: it travels in its own tagged frame, and the receiving end drops one that came any other way ([08](08-relay-and-paths.md), section 8.1); the owner's limits, each class charged to its own | two ends acting together can hide VPN inside ordinary traffic. They are then held to the ordinary limits and consent, which the owner did give |
| 24 | **Logs reveal where people go** | [12](12-robustness.md), section 12.5: no destination, address or name is ever logged | an exit's own log holds a day's byte total per account, so it shows which days an account used that exit. Connection records, for members who are recorded, are files of their own and never a log |
| 25 | **A block nobody can lift**: the helper blocks the machine and nothing can stop it | the hold is bounded by a clock that neither a greeting nor a new request for the block stops or sets back, so an agent that keeps crashing cannot hold a machine for ever; a failed undo never adds a block; a stop is honoured in every version ([12](12-robustness.md), section 12.3) | if the helper cannot remove its own rules, they stay until it can or the machine restarts |
| 26 | **A member uses an exit without the permission, or after losing it** | an exit serves only accounts that hold *Use VPN*: the server reads its own roles; a member's exit is told by its server, which says a changed role at once, and a no ends the stream at once ([07](07-exit.md), section 7.10) | about a minute on a member's exit that cannot reach its server, after which its connections end with its session; ten minutes when the server holds the link and does not answer; five minutes at most for a change the server failed to say ([21](21-without-the-workspace-server.md), section 21.1). A server a person offers to people they name is that person's own choice |
| 27 | **A modified client sends VPN over a relay the policy closed** | the other end drops what arrives by a closed path; a volunteer and the workspace server drop tagged packets themselves; our edge and TURN relays read nothing and check nothing ([08](08-relay-and-paths.md), sections 8.1 and 8.3) | two modified clients acting together can carry VPN over a relay as ordinary traffic, which no relay can tell apart. On our edge and TURN hosts it is bounded by their own limits and spends their own workspace's relay allowance; a volunteer holds it to its ordinary limits; on Cloudflare's relay it breaks the terms members accept |
| 28 | **A volunteer says it relays VPN and drops it** | its word only decides whether an end sends; its own check is the authority, so nothing unsafe follows. The tunnel gets no answer and says so | the route's own connection is unharmed, so relay health does not see it and nothing moves the route. VPN to that server stays down on that connection until the route changes or the person stops connecting through volunteers. A volunteer can already do this to anything it carries |
| 29 | **An exit's connection records are read by someone else, outlive their time, or are turned on unseen** | owner-only files on the exit's own disk and nowhere else; the exit deletes them itself when their stated time is up; the default is in the offer and the outcome in every grant, so turning it on ends the tunnels of members who follow the server, and each is asked again ([20](20-connection-records-in-use.md), section 20.4) | whoever controls the exit's machine reads them, and they are not encrypted by us; an operator can record outside our software, as on any exit |
| 30 | **A member's choice about records is ignored, or changed by someone else** | the choice travels in every `ask` and the grant answers it; the client uses no grant that says more than the member chose and agreed to; turning records off, nothing is sent until the exit confirms; the choice is changed only by its own action, behind the ownership gate ([19](19-connection-records.md), section 19.4) | an exit that says counts and records anyway, as on any exit |
| 31 | **An exit that cannot write its records goes on serving, or cuts everyone off** | it ends each tunnel it was recording and refuses new ones that would be recorded, and serves members who are not recorded as before; the member and the operator are both told why, naming no member and no destination ([19](19-connection-records.md), section 19.8) | until the operator acts, recorded members are refused. One member connecting fast can bring that about, within the rate cap, and the records name them |
| 32 | **A network keeps a member from their workspace until the block ends** | the limit is the owner's choice, and the line under the kill switch says it; when it ends the block the person is told, in the page and by a notice, and an unattended client's log says so ([21](21-without-the-workspace-server.md), section 21.3) | after ten minutes that machine's traffic leaves unprotected on that network. Someone who must never send unprotected turns the VPN on again, or stays off that network |
| 33 | **A hostile network makes itself "local"**: it hands out public addresses, or announces routes for them, so that traffic to them leaves outside the VPN | only the fixed private ranges and the person's own entries bypass, and a network adds nothing to either. The firewall refuses those addresses outside the tunnel first; the helper then gives the tunnel routes that beat the network's ([22](22-bypass-list.md), section 22.5) | on macOS a route announced for one single address cannot be beaten, so that address is blocked, not carried |
| 34 | **A private address reaches a stranger**: on a network that is not the person's, a private address that is not connected goes to that network's router | this is what *Local network* means, by the owner's ruling, and its preview says so. Turning it off, or adding only one's own network, is one step. A lookup is never bypassed | the router of any network a person joins sees which private addresses they contact, and what is sent to them in the clear |
| 35 | **The bypass list is changed by someone else**: an admin, a server, an exit, another page, an older window | it has two writers, the person and an unattended node's start-up file. No wire message has a field for an entry. Requests come only from a listed origin or the tray (threat 12). Each change is its own request, so an older window cannot restore a removed entry | another program running as the user can add an entry, as it can turn the VPN off (threat 13). The state's sentence counts the person's entries in effect |
| 36 | **A list that is the VPN turned off** | no entry is wider than a /8 or a /16, and the list holds 64 networks at most. A public entry carries its warning | 64 entries can still cover most of the IPv6 in use: the person's own choice, warned on each |
| 37 | **A client reads an exit's cloud credentials** through its metadata address | a fixed list that no operator setting opens, refused twice, with DNS to a named resolver the one exception ([23](23-bypass-list-in-use.md), section 23.4) | a provider whose metadata address is neither link-local nor on the list |
| 38 | **The VPN stops for a reason nobody chose, and traffic leaves in the clear** | with the kill switch on, only the person turning the VPN off, a pause and the ten-minute limit lift a block; every ending of a tunnel is placed in one function with no catch-all; a lift the person did not click raises a native notice ([24](24-when-blocking-lifts.md)) | the limit itself: after ten minutes without the workspace or the agent, traffic leaves unprotected, as the line under the switch says. While only the VPN server is out of reach the block has no end, as the owner decided: the machine is offline until the VPN returns or the person turns it off. With "Only these networks", name lookups are never protected |

## 11.3 The helper

The only code that runs with privilege, so it gets its own rules.

- **Who may call.** Checked before a byte is read: code signature on macOS, authorised user on
  Linux, user and signed image on Windows. On Linux the program must also have
  the group that only the package gives. The command a person runs by hand to turn a block off
  is the installed agent's own program, so the same check admits it on every system. The helper
  keeps the user who turned the VPN on, and refuses a turn-off from any other user who is not
  an administrator. A connection that fails is told at most why, and closed.
- **What it accepts.** One typed message format with a version. A `Plan` is data: addresses,
  routes, resolver addresses, a choice among fixed firewall shapes. There is no field that is a
  path, a command, an interface name chosen by the caller, or free text.
- **What it checks again.** Tunnel addresses must be private or unique-local. Routes may only
  point at the device it just created. Resolvers must be in the grant. The bypass list must be
  inside the bounds a person's own list has. The loopback exception cannot be removed by a `Plan`.
- **What it runs.** System interfaces called directly: the routing socket, netlink, the filtering
  platform. Where a system tool is the only interface, it is called by absolute path with
  arguments built from validated numbers, never through a shell.
- **What it holds.** On Linux, `CAP_NET_ADMIN` only, with no new privileges and a read-only view
  of the system apart from its own state directory. On macOS and Windows, the narrowest account
  that can do the work.
- **Its files.** One journal, owned by root, in a directory only root can write, replaced by
  rename. It follows no link and opens nothing whose name came from the caller.
- **Its tests.** The message parser and the `Plan` validator are fuzzed. Every refusal has a test.
  The kill-between-steps test of [13](13-testing.md) runs on all three systems.

Windows needs one thing first: signed binaries, so that "the installed, signed agent" means
something. Decision 6.

## 11.4 Out of scope

- Anonymity against someone who can watch both ends of a path.
- Protection from the exit you chose.
- Protection from other programs already running as you.
- Hiding that you use Citadel: what the tunnel runs over stays outside it.
- Hiding your address from your workspace's own server: the connection to it carries the tunnel.
- Hiding your address from the people you connect to directly, for chat, files or calls, unless
  Citadel's own traffic is sent through the VPN too ([06](06-client-os.md), section 6.4). With
  that on, whoever was given the address before keeps it, and a workspace server that is too old
  to be asked goes on giving it.
- Per-app tunnelling, port forwarding, exits on macOS and Windows.

## 11.5 Before it ships

1. A written review of the helper on each OS, by someone who did not write it.
2. The leak suite green on each OS, with every negative control shown to fail.
3. Fuzzing of the frame parser, the `Plan` validator and the rule renderer in the SDK's existing
   fuzz harness.
4. The terms text reviewed with the consent wording.
5. A read of the VPS host's and any exit operator's acceptable-use terms for running an exit.

# 3. Roles and capabilities

## 3.1 Three roles

Every node has one VPN role. It applies to clients, volunteers and servers alike.

| Role | Means | Pipeline |
|---|---|---|
| `off` | takes no part for others | none |
| `relay` | forwards VPN-tagged packets between two other nodes; never opens them | hop |
| `server` | handles VPN packets addressed to it: sends them on, returns the answers | exec |

Using a VPN is not a role. Any node can run `read` toward a node whose role is `server`.

A role is declared **per connection**. A node may be `server` toward one peer and `off` toward
everyone else. On the wire the role is two bits, `RELAY` and `SERVER`; neither set is `off`.

**What reads `relay`.** The bit is the advertised role: what the agent, the page and the
workspace server read. It decides nothing about a packet or a route. The SDK decides those by
the volunteer's own word on its direct leg ([08](08-relay-and-paths.md), section 8.2), because
the code that forwards and chooses routes cannot see a `Hello`: the lane is the agent's. One
value feeds both, the SDK's volunteer VPN setting. The agent's `Hello` takes its bit from the
settings it hands the SDK, not from a second reading of its own record, and a test holds the
bit and the word equal for every setting.

## 3.2 One exchange: `Hello`

Of the five things called capabilities (01, section 1.2), exactly one becomes the home of VPN
roles: the SDK's `Hello`. It is already the first frame each side sends on a peer connection,
already per connection, already sealed end to end, and already built to gain fields.

Four small changes, all to that mechanism:

1. **A setting id and two bits.** `SettingId::VPN` (the next free id), with `RELAY` and `SERVER`
   in its `CapabilityBits`. A `Hello` that does not list the setting says `off`.
2. **One appended field**, read as absent by an older peer: per-setting bodies,
   `Vec<(SettingId, Vec<u8>)>`. The negotiation crate stays ignorant of what a body holds, as it
   is of every setting's value today. The VPN body is section 3.3 or 3.4.
3. **`Hello` may be sent again.** Today it is sent once and the first one received is kept. A
   later `Hello` replaces the stored one and wakes whoever watches it. That is how a role toggled
   mid-session propagates.
4. **The lane on client-server connections.** Today only a peer connection starts it. It starts
   on a client-server connection when both ends are at or after a new `*_SINCE` protocol constant,
   the same gate pattern as `PEER_RELAY_SINCE`. An older end never sees a lane frame.

With that, every Citadel connection opens the same way, and each side learns the other's role at
establishment and at every change. Nothing is added to the connect or register packets.

One thing changes in the agent, and it is new there. Today the agent splits every channel, to its
server and to peers, without opening the lane, so the SDK sends an empty `Hello` for it. The agent
now opens the lane once per channel, before splitting it, with one `Hello` built in one place: the
roles from here and, on a peer channel, the datagram pair's setting from 15, section 15.6. A
`Hello` sent again is that same one with the roles replaced, never one built afresh, because the
SDK refuses a replacement that drops a setting already in use.

Registration carries nothing, as today. A new account's first connect follows it, and capabilities
arrive with that.

### Why not the other four

- **The connect packet.** Its server answer is node-wide, so it cannot differ per member, and it
  cannot be re-sent.
- **`PostConnect`.** The workspace server reads and rebuilds it, so it would learn which peer
  offered which role to whom.
- **`ServerCapabilities` in the workspace protocol.** Only windows ask for it, and it cannot cover
  peer connections.
- **The messaging layer's flags.** A layer above the one that forwards packets.

## 3.3 What a `server` says about itself

The body a node with the `SERVER` bit attaches. Small, and enough to choose and to connect.

| Field | Meaning |
|---|---|
| `label`, `region` | what a person sees. The region is the operator's own statement, or absent; never guessed |
| `serves` | `Internet`, or the networks it routes to |
| `v4_pool`, `v6_prefix` | the address ranges it grants from |
| `resolvers` | the DNS servers a client should use while connected |
| `mtu` | 1280 |
| `records` | what it keeps by default, byte counts or connection records, and the days a record is kept. A member's own choice can differ, and the grant says the outcome for each tunnel ([19](19-connection-records.md), section 19.4) |
| `limit` | per member and in total; each may be unlimited |
| `audience` | `Workspace` or `Named`: whom it serves. `Workspace` is every member who holds *Use VPN* now; `Named` is the people its operator named, of whom each must hold *Use VPN* too; the offer does not list them ([07](07-exit.md), section 7.10) |

## 3.4 What the workspace server says: the list

The workspace server's body carries its own offer if it is a `server`, and the **list of other
nodes it advertises**.

```mermaid
flowchart LR
  X["a node, role server"] -- "its Hello, on its own connection" --> S["workspace server"]
  A["admin's choice:<br/>which nodes to advertise"] --> S
  S -- "its Hello to each member:<br/>the signed list" --> C["member's agent"]
```

- **How the server learns the candidates.** Every node's `Hello` reaches it on that node's own
  client-server connection, and a node that runs an exit says `server` there, with its offer.
  Nothing new is asked of them.
- **Admin policy is applied here and nowhere else.** The admin, holding `ManageNetwork`, chooses
  which nodes are advertised. A node the admin did not choose is simply not in the list. There is
  no second enforcement layer.
- **Who is shown the list.** Members whose workspace role holds a new permission, `UseVpn`. Guests
  are never shown it. To give two groups different exits, advertise different nodes to each. A
  server that is itself an exit holds its own role and offer to the same rule: a member without
  the permission is told `off`, and an ask from them is refused with a reason.
- **Relays are not in the list.** A relay is found by the relay system that exists
  ([08](08-relay-and-paths.md)).
- **When a new list goes out.** When the admin saves, when a node starts or stops offering,
  changes its offer or loses its link, when a member's role changes, and before the last one
  expires. Changes that arrive within a moment of each other go out as one list.

Each entry: the node's account id, its label and region, its role bits, the fingerprint of its
identity key, and a digest of its offer.

**Authentication.** The list is signed with the workspace server's identity key (ML-DSA-65, the key
an agent already pins for its server), over: the workspace, a serial number that only rises, the
issue time, an expiry, and the entries. The serial is kept in the server's store, so neither a
restart nor a corrected clock can lower it. Signing and verifying are one more purpose beside
that key, in the identity crate where every other use of it lives; the pure check below is handed
the verification and holds no key.

A client accepts a list only if all of these hold. The check is one pure function.

1. The signature verifies under the server's key: the pinned one, or, for an account that pinned
   none (a sign-up in the page), the one the server's `Hello` carries beside the list, taken only
   when its SHA3-256 is the id the server named in this session's own sign-in answer. A server
   that names another id than the one this device took lists from is refused, not taken up.
2. The serial is not lower than the last one accepted for that workspace on this device.
3. It has not expired. The server re-sends before expiry, as it does on any change.

And before using an entry:

4. The peer key exchange proved the identity whose fingerprint the entry names. The SDK already
   records what the exchange proved.
5. The node's own `Hello` says `server`, and its offer matches the digest.

A mismatch refuses the entry, with a reason a person can act on: "This server's details changed.
Ask your workspace admin."

**To whom a node says `server`.** Per connection, as section 3.1 says, and with its offer each
time. To its workspace server, so that an admin can advertise it, once the account it tells of
a failed record can be told ([20](20-connection-records-in-use.md), section 20.3). To a peer
once that peer may use it ([07](07-exit.md), section 7.10), and to each person it is offered to by
name until the server says no: they ask to be confirmed only once they know of the offer, and
hearing it admits nobody. To its workspace server a node also says which rooms and offices
it is offered to, and a member's agent which computers it asks to be confirmed to; neither is in
a `Hello` to a peer. Every other peer hears `off`.
Checks 4 and 5 read what the node said on the client's own connection with it.

## 3.5 Peers choosing for themselves

Between two ordinary peers each still chooses its own role and says so in its `Hello` on their
connection. One may use the other as a relay or a server if both agree. This is independent of the
workspace server's list: the server does not see a peer connection's `Hello`.

- A person offers `server` by a setting of their account, off until they turn it on: to everybody
  in the workspace, to people they choose, or to the people of rooms they choose. Who hears of it
  and who is served are two things ([07](07-exit.md), section 7.14).
- The agent reads each peer's own `Hello` for this. A peer whose `Hello` to you says `server`
  with an offer is a person who shares their connection with you.
- A peer's `relay` bit is the Volunteer → VPN relay switch, and applies to whoever the existing
  volunteer scope already covers.

## 3.6 Combining the two sources

| | Workspace servers | People |
|---|---|---|
| Comes from | the signed list | a peer's own `Hello` to you |
| Chosen by | the workspace admin | that person, whose offer includes you |
| Shown as | "Servers from {workspace}" | "People who share their connection with you" |
| Picked automatically | yes | never; only when you choose one |
| Consent | once per workspace | once per person |
| If it appears in both | shown once, as a workspace server | |

The switch is available when at least one workspace server is listed, or a person you chose is
offering. Otherwise it is disabled and says why ([10](10-ui-ux.md)).

## 3.7 Consent and trust

Whoever handles your packets can see where they go. The UI says so at the moment it matters.

- **First use of a workspace's servers.** "Your internet traffic will pass through servers chosen
  by {workspace}'s admins. They can see which sites you connect to, not what you send to sites that
  use HTTPS." One confirmation per workspace, stored on the device.
- **First use of a person.** The same sentence with their name, and: "{name} is not a server your
  workspace provides."
  The agreement is to the identity their computer proved and to the records it said it keeps.
  Another identity, or records of more, asks again and ends a tunnel that runs. The page sends the
  identity and the records it showed, and the agent refuses where the offer differs from them. The
  name shown is the contact's, never the
  label the computer gives its offer.
- **Offering to be someone's server.** "Traffic from {name} will leave from your internet
  connection, under your address. You may be held responsible for it." Everybody, chosen people or
  the people of chosen rooms; the owner can change it at any time; off by default. The offering side's local network and outgoing mail are
  blocked unless the owner opens them ([07](07-exit.md)).
- **Offering to relay.** The Volunteer switch and the terms, as for relaying today.

**A consent is an action the agent records, never a setting the page saves.**

- The page asks; the agent writes. For a workspace the agent binds the consent to the server
  identity it pinned for that session, so the page handles no identifier, and a different server
  behind the same name does not inherit the consent.
- Settings are saved whole. A consent kept among them could be erased by a second window saving
  an older copy, and the tunnel would then refuse for no reason the person could see. So consents
  are added and withdrawn one at a time, and read back in the view.
- The agent remembers which servers were listed when the person agreed. One added later is marked
  new: it is announced once, and it is never picked automatically until the person has seen it.
  That is the answer to a workspace adding a hostile server after trust was given.
- The agent refuses to start toward a source that was not agreed to, whatever a page asks.

What the trust rests on: the list is the admin's signed word; the node's identity is proved by the
key exchange; the content of traffic to HTTPS sites stays private from the exit as from any network.

## 3.8 A role changes mid-session

```mermaid
sequenceDiagram
  participant C as Client (read)
  participant S as Workspace server
  participant X as Exit (exec)
  X->>S: Hello: role server, offer
  S->>C: Hello: signed list holding X
  C->>X: peer connect, then read begins
  Note over X: its owner sets the role to off
  X->>C: Hello again: role off
  X->>S: Hello again: role off
  S->>C: Hello again: signed list without X, higher serial
  Note over C: read ends with "server stopped offering".<br/>The client chooses again, or stops.
```

- The exit also refuses further packets with a reason, so a lost `Hello` cannot leave the client
  sending into nothing.
- The list names the advertised nodes that are connected and offering now. So a node leaves it
  when an admin stops advertising it, when it turns its role off, and when it goes offline, and
  every member is sent the new list. A client using that node is told "{server} is not available
  right now", which is true of all three, and chooses again. A node that comes back is the node
  the person already agreed to, not a new one.
- A relay turning VPN relay off drops the tagged packets from that moment. The path fails over as
  any failed relay does today.

## 3.9 Reaching a server, choosing one, failing over

- **The workspace server itself is the `server`.** Packets go on the client's own connection to
  it. This is the simplest path and the default where it exists: a self-hosted server.
- **Another node is.** The client opens an ordinary peer connection to it. That connection's route
  is chosen as every peer connection's is: direct where possible, otherwise through a relay. The
  first use registers the two accounts as peers, the step that exists; an exit accepts it for its
  audience by itself.
- **Choosing among several** is one pure function. In order: the server the person pinned; the
  one that last worked; the lowest measured round trip among those already connected; the admin's
  order. An unmeasured server is never described as measured.
- **Failing over.** When the server in use stops offering, or its connection is given up by the
  existing reconnect logic, the client chooses again without the failed one. Traffic waits behind
  the kill switch meanwhile. Open connections to websites do not survive a change of server: the
  address they appear from changes. The new exit answers packets of unknown connections with a
  reset, so applications reconnect at once instead of timing out.

# 12. Robustness

## 12.1 Rules the design keeps

1. **A pipeline ends, it never hangs.** Every end is a typed reason. Starting again is a new task.
2. **The machine is restored by dropping a value**, not by remembering to call something.
3. **Nothing is unbounded.** Every queue has a size and a rule for when it is full.
4. **No wait without a limit.** Asking for a grant, the helper's answer, a peer connect: each has
   a stated deadline and a stated reason when it passes.
5. **One source of each fact.** A server's role is in its `Hello`. Whether a volunteer relays VPN
   is one setting: its check reads it, its word reports it and its `Hello` advertises it. The
   limits are in the volunteer settings. The state the UI shows is the pipeline's own, published
   once.
6. **A fallback never looks like the real thing.** An unmeasured path says "not measured". A held
   connection says "blocked". A relay's refusal says why.

## 12.2 Failure modes

Where a row says a tunnel stops or ends, it stops carrying. With the kill switch on the block
stays, whatever the reason: only the person, a pause and the ten-minute limit lift it
([24](24-when-blocking-lifts.md)).

| What fails | Noticed by | What happens | The person sees |
|---|---|---|---|
| The agent process | the helper: its socket closes | with the kill switch on the helper holds, for ten minutes at most; with it off it restores. Quitting, being stopped by the system and an update are not a turn-off ([24](24-when-blocking-lifts.md), section 24.3) | "Blocked", or normal internet |
| The helper process | the agent: its socket closes; the OS restarts the helper | the helper replays its journal; `read` ends and is started again | "Reconnecting…" |
| The device is removed underneath us | `get_from_os`'s source ends with an error | `read` ends; one restart; then stop with the reason | "The VPN device was removed" with *Turn on again* |
| The link to the workspace server drops | the existing supervisor | the existing heal, for about a minute; a peer connection is untouched while it lasts | "Reconnecting (attempt n…)" |
| The workspace server is out of reach for over a minute, or restarts | the heal gives up, or is refused at once | the session ends and every peer connection with it, a tunnel through a member's exit included. The agent reconnects, and opens the tunnel again when the session is back, with nothing asked of the person. With the kill switch on the block lasts ten minutes at most, counted from the later of the tunnel's stop and the workspace's loss: then the tunnel goes off, the machine is put back and the person is told why. With it off the wait has no limit. If the reconnect gives up first, the account is signed out, the tunnel stops and the internet returns ([21](21-without-the-workspace-server.md)) | "Reconnecting (attempt n…). Internet is paused." Past the limit: "{workspace} couldn't be reached for {limit}, so the VPN turned off and blocking ended." |
| The datagram channel is gone after a heal | `get_vpn_packets` ends | on a peer connection the channel follows the route, as today; on a client-server connection it is restored by the fix this plan lists (01, gap 4) | "Reconnecting…" |
| The exit stops answering | no grant refresh for 60 s | `read` ends with "server not answering"; choose again. A tunnel left blocked on a chosen server tries again by itself when its connection to that server returns ([21](21-without-the-workspace-server.md), section 21.2) | "Trying {next}" |
| The exit turns its role off | its `Hello`, and its refusals | `read` ends with "stopped offering"; choose again | "{server} stopped. Trying {next}" |
| The admin stops advertising it | a new signed list | the same | "No longer offered by {workspace}" |
| A volunteer turns VPN relay off | its word, within a second | both ends stop sending, with the reason; the heal loop asks for a route that carries VPN ([08](08-relay-and-paths.md), section 8.3); a pinned route stays, and says so | "The relay that reaches {server} right now cannot carry VPN" |
| A relay dies | the path selector | the existing fail-over to the standby or another path | "Using another path", briefly |
| The path narrows | the live budget | packets are split from the next one on | nothing |
| The path cannot carry datagrams at all | no datagram channel | phase 1: stop with the reason. Phase 2: the bounded fallback | "This network blocks…" |
| The network changes: Wi-Fi to cable, sleep, wake | the helper's route watch; the supervisor | sockets rebound; rules refreshed; heal | "Reconnecting…" for a moment |
| A sign-in page network | the OS's own signal | wait; offer the timed pause | "This network needs you to sign in" |
| Another VPN is in use | the helper, by the kind of its interface | with all traffic through ours, its traffic is carried by ours or blocked; the person is told, and can add its range to the bypass list ([06](06-client-os.md), section 6.7) | a notice naming it |
| The default gateway changes | the helper's route watch | the bypass list's routes are replaced to follow it; the firewall never opened meanwhile ([22](22-bypass-list.md), section 22.6) | nothing |
| What the tunnel must carry overlaps a network the machine is on | the pure `plan`, before anything changes | nothing is changed until the person chooses; an unattended node answers from its start-up file | the overlap notice |
| The exit's address pool is full | `opening` | a refusal with that reason | "{server} is full" |
| A limit is reached | `count` | packets over it are dropped; one notice per minute at most | "Limited" |
| An exit cannot write a connection record, or its records reach their size | the writer's answer | it ends each tunnel it was recording and refuses new ones that would be recorded, until a write succeeds; members who are not recorded are served as before; the operator is told once ([19](19-connection-records.md), section 19.8) | "{server} couldn't write its connection records, so it ended your connection." |
| A member's node cannot tell the account its file names | the workspace server's answer | at a start the node is not an exit: its role is off until the account is a contact of it, and its log says what to do. A running exit keeps running, and its log says that nobody can be told ([20](20-connection-records-in-use.md), section 20.3) | the server is not listed until it starts |
| A member changes their choice about records while connected | the next `ask`, sent at once | the grant says the new outcome and the tunnel stays up; turning records off, `read` takes nothing from the device until the grant confirms ([19](19-connection-records.md), section 19.4) | the status line follows the grant |
| The exit's egress queue is full | the bounded queue | new packets dropped and counted | slower, never stuck |
| Helper and agent versions differ | their greeting | the switch stays off; a block the helper holds can still be turned off | "VPN support needs updating" |
| The agent updates itself while connected | the updater's swap | the helper holds; the new agent greets, asks for the block and inherits the time left; the clock ends when its session is back or its tunnel is applied | "Reconnecting…" |
| The agent returns to a helper that is holding | the helper's greeting | the agent shows the block and starts the tunnel again, or the person turns it off | "Blocked" with *Turn VPN off* |
| An undo fails | the helper | the rules follow what the person chose (06, section 6.6); the journal is kept and the undo tried again; a restart clears what is left | "VPN support could not put back {what}", and "If it stays, restart your computer" |
| The machine loses power | next boot | routes were never persistent; the helper puts DNS back first thing, then blocks again for the limit or restores, by its journal | nothing, or "Blocked" until the agent is back |
| Clock jumps | not relied on | deadlines use a monotonic clock; a list's expiry has slack and is re-sent well before it | nothing |
| Two accounts want the tunnel | the agent: one device per machine | the second is asked whether to take over | "VPN is on through {other}" |

## 12.3 Crash-safe restoration, in order

What the helper does on start, before accepting a connection:

1. Read the journal. Empty: nothing was changed; go on.
2. If the last record is "hold": re-apply the blocking rules and wait for the agent, for the
   whole limit the agent set with the `Plan`, whatever the machine chose for an agent that
   stops, or for the time left of a clock that was running; then restore. A machine is never
   left blocked for ever with no agent.
3. Otherwise restore, newest change first: firewall rules, DNS, any exception routes.
4. Remove a stale device if one of ours is left.
5. Truncate the journal.

Every step is safe to repeat. The kill-between-steps test proves it.

Four rules keep "never blocked for ever" true:

- **The hold's clock starts when a tunnel that was up loses its agent,** or when the helper
  restarts over one. While an agent is connected, the helper counts from the agent's reports,
  and starts the clock itself if they stop ([24](24-when-blocking-lifts.md), section 24.6). A
  running clock is not stopped or set back by a connection that opens and closes (the agent's
  own status check is one), by a greeting in this version or another, by an agent that asks for
  the block again, or by a start that failed, which returns to the hold with the clock it had.
  An agent that starts again inherits the time left. The clock ends early only when the agent
  reports that the workspace session is really back, when a new tunnel is applied, or on a
  turn-off.
- **A failed undo never adds a block.** The rules follow why the helper is undoing
  ([06](06-client-os.md), section 6.6).
- **The helper does not exit over a failure.** It keeps listening, names what is stuck when the
  agent greets, refuses a new `Plan` until the old one is undone, and tries again.
- **A stuck undo ends at a restart at the latest.** That is the bound when the helper cannot
  remove its own rules, and the page says so. What the kernel held is gone, and the helper undoes
  the journal again instead of holding it ([06](06-client-os.md), section 6.6).

**The limit is ten minutes,** decided by the owner on 2026-12-24. The helper accepts up to a day,
as a bound on what any agent may ask. The agent sends the time after which its own reconnect
gives up on a server it cannot reach: one value, written once, which also limits a block held
because the workspace cannot be reached ([21](21-without-the-workspace-server.md), section 21.3).
One line under the kill switch speaks for both, and its number comes with the settings view,
never written into the page, because a person whose Citadel has stopped should not have to
guess when the internet returns.

**An agent that starts again behind a block knows where its server was.** The block drops DNS, so
each account keeps the addresses its `wss://` server last had, in the account's own file:

- They are saved at a sign-in, from a lookup made with no tunnel and no block in the way.
- They are used while a tunnel or a block is on, before the resolver's answer, and otherwise only
  when nobody answers for the name. They say where to dial: the server's certificate and its
  pinned identity decide who it is.
- An agent run with `--dangerous` neither uses nor writes them, and a server reached without a
  certificate has none. A removed account takes its own along.
- One that is missing or cannot be read opens nothing: the block stays, the clock runs on, and
  the log says why.

**While blocking is on, no website is asked for this computer's address.** Outside it, setting up
a direct connection asks a few websites for the public IPv6 address; STUN tells the IPv4 one.
From before the first rule of a tunnel until the last rule of a tunnel or a block is gone, the
question is not asked, and one already asked is dropped. The states with no tunnel count too:
reconnecting, an agent that has just started again, a lost exit. The cost is that two people who
could connect directly only over IPv6 use the relay while the VPN is on. Help text: "While the VPN
is on, some direct connections go through a relay instead. Your messages stay encrypted end to
end." Linux today; macOS with its other work on the agent's own connections (milestone 3).

## 12.4 Bounds

| Thing | Bound | When full |
|---|---|---|
| Citadel's outbound datagram queue | 512 | drops the oldest (exists) |
| `read` reading from the device | waits for `room()` | the OS's own device queue fills, and TCP inside slows down |
| Inbound queue before the device | 1024 packets | drops the new one |
| Reassembly | 64 packets, 2 s | discards the oldest |
| The exit's queue per client | that client's own outbound datagram queue, 512 | drops the oldest. The exit never waits on one client |
| VPN frames waiting for a volunteer's leg | the same outbound queue, 512 | drops the oldest; a frame goes on only while the leg is at most half full (08, section 8.1) |
| An exit's byte counts | two days, in memory | a day is written to the log and forgotten (07, section 7.7) |
| An exit's connection records | open connections up to the cap per client; on disk, the stated days and the stated size | at the cap the idle one is written early; at the size the exit stops the tunnels it records and serves the rest (19, section 19.8) |
| A block held because the workspace cannot be reached | ten minutes from the later of the tunnel's stop and the workspace's loss; a second loss does not start it again | the tunnel goes off and the machine is put back (21, section 21.3) |
| The exit's table | the pool's size, and a client limit | refuses with "full" |
| Addresses kept for absent clients | one day | freed |
| The fallback lane, phase 2 | a few dozen packets | drops the new one |
| The journal | one tunnel's changes | replaced each time |
| A client tunnel's memory | under 4 MB, gated at 8 | the gate fails the build |

## 12.5 Observability without watching people

**Counted** (numbers only; per pipeline, per reason):

- packets and bytes in each direction; fragments made and reassembled; reassembly discards;
- drops by reason: queue full, over limit, not the sender's address, destination not allowed,
  malformed, VPN relay off;
- opens, grants, refusals by reason; ends of `read` by reason; fail-overs; helper restores;
- round trip and loss, from the estimator that exists; the live datagram budget.

**Logged** (state changes only): the switch on and off; each state of section 10.4; each refusal
reason; each helper step, by its kind; an exit's records default changed, and by whom; an exit
that cannot write its records, and when it can again.

**Never logged or sent anywhere**, at any level, by any node:

- a destination address, port or name; a DNS query; a packet's bytes;
- a client's granted address beside its account;
- the physical network's addresses, name or resolvers.

A gate searches the VPN crates for log calls that take a `Packet` or an address type. The one
line an exit logs about a member is a day's byte total for an account ([07](07-exit.md), section
7.7): no address and no time of day. It stays in the exit's own log, and nothing we receive
carries it. Connection records, for members who are recorded, are written to files of their
own on the exit and are not a log; no log line carries one ([19](19-connection-records.md)).

**Who can see what:**

- the person: the VPN section, and the agent's own log;
- an exit's operator: a day's byte total per account, in the exit's log, and the connection
  records of members who are recorded;
- a relay's owner: the tunnels they carry, as today;
- us: the opt-in diagnostics that exist receive state changes and refusal reasons, never traffic.

## 12.6 What makes it stable to change

- The pure transforms hold nearly all the logic, and their tests need no network.
- The two I/O ends are thin, and each has a conformance test any implementation must pass: a
  `PacketSource` and `PacketSink` over a real device in a network namespace, and the in-memory
  pair, are held to the same behaviour.
- The wire additions are four numbers and one appended field, each behind a protocol version.
- The feature compiles out, so a problem found late removes it from a release without a revert.

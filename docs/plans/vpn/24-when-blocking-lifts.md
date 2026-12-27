# 24. When blocking lifts

"Block internet if the VPN drops" is on by default ([10](10-ui-ux.md), section 10.2). This file
is the whole rule for it, decided on 2026-12-25: when the block begins, the only things that
lift it, and what every other ending of a tunnel does. The firewall that does the blocking is
in [06](06-client-os.md), section 6.5; the helper's hold in [12](12-robustness.md), section
12.3; the workspace out of reach in [21](21-without-the-workspace-server.md).

## 24.1 The rule

**The block begins when a tunnel's rules are first in force.** Before that nothing is blocked. A
first start that fails leaves the machine as it was, and the page says that the VPN is off and
"You are not protected."

**From then on, with the kill switch on, three things lift the block and nothing else does:**

| What lifts it | How | How the person knows |
|---|---|---|
| The person turns the VPN off | at once; the machine is put back | they did it |
| The person pauses it | for five minutes at most; then the tunnel is back, or the block is | the pill counts down |
| The ten-minute limit passes | the workspace has been out of reach for ten minutes without a break ([21](21-without-the-workspace-server.md), section 21.3), or Citadel itself stopped or hung ten minutes ago ([12](12-robustness.md), section 12.3, and section 24.6) | the state says why, and a native notice is raised; an unattended machine's log says it |

- **No limit while the workspace can be reached.** Decided by the owner on 2026-12-25: when
  only the VPN server cannot be reached, blocking stays on until the VPN is back or the person
  turns it off. The ten minutes are for the workspace out of reach and for Citadel stopping or
  hanging, and for nothing else.
- **One number.** Both limits are one value, written once, and the page reads it from the
  settings view ([12](12-robustness.md), section 12.3).
- **A lift the person did not click raises a native notice.** Traffic now leaves unprotected,
  and nobody may be looking at the page.
- **Turning the kill switch off while it blocks** lets go at once, also while the workspace is
  out of reach and no tunnel can be made. Until the helper has confirmed it, the page claims
  neither that something is blocked nor that nothing is.
- **A page with no signed-in account** can see the block, and end it where the agent admits only
  connections of its own user. Where it does not check that, another person of the computer may
  be asking: the agent refuses and names the command that turns the VPN off.
- **With the kill switch off** none of this applies. When the tunnel stops, the rules and routes
  are removed and traffic flows normally, as the page says. **Open:** what the helper does
  when the kill switch is off and a connected agent falls silent. Nothing here settles it.

## 24.2 Every other ending keeps the block

The tunnel stopped carrying, the person did not turn it off, and the limit has not passed: the
block stays and the state says why. *Turn VPN off* and *Pause for 5 minutes* are offered beside
the state's own action ([10](10-ui-ux.md), section 10.4).

| The tunnel stopped because | Also decided |
|---|---|
| The exit cannot be reached while the workspace is up | tried again by itself when the connection to the exit returns ([21](21-without-the-workspace-server.md), section 21.2) |
| The exit stopped, or no longer offers | |
| The workspace no longer lists the server | |
| The workspace took *Use VPN* from this account | nothing is retried |
| The exit could not check access, or could not write its records | |
| A limit was reached | |
| The path is too narrow for the tunnel | |
| A relay rule: the workspace keeps VPN off relays, or the route's relay or a pinned relay cannot carry it | VPN resumes when a route that carries it stands ([08](08-relay-and-paths.md), section 8.3) |
| Only the path through the workspace server is left | **a wait, not a refusal:** that path never carries VPN, and VPN resumes by itself when another stands |
| The workspace's server has no VPN | |
| The server changed, or sent a new grant that is refused or cannot be planned | |
| A network the machine joined overlaps what the tunnel carries | until the person answers ([06](06-client-os.md), section 6.3) |

Whether a tunnel is tried again by itself is said for each state in section 10.4. It does not
change the rule: tried again or not, the block stays, and while the workspace can be reached
it has no end time (section 24.1).

**One function, no default case.** The agent places every ending a tunnel can have as *keeps
blocking* or *lifts*, in one function with no catch-all. A new ending does not compile until
someone has placed it. Today's endings: refused when asked (not offered, not for you, over the
limit, closing, could not check); closed by the exit (stopped, no longer offered, path too
narrow, over the limit, not for you, could not check); the grant changed; the path too narrow;
the path refused; lost; retry; unusable. None of them lifts.

**One list of what may lift.** What may lift a block is written once, as one list: the VPN was
turned off; it was paused; the limit passed; or a first start never made a tunnel, where
nothing was blocked yet (section 24.1). Everything else keeps the block, and a reason the list
does not know keeps it too.

## 24.3 What is not a turn-off

| Event | What happens |
|---|---|
| The agent quits, is stopped by the system, or replaces itself in an update | the helper holds, for ten minutes from when the agent's connection closed. The agent that starts next inherits the time left and brings the tunnel back (section 24.6) |
| The agent gives up on the session, and the account is signed out by it | the block stays until the ten minutes of section 21.3 have passed, then lifts with the notice |
| The server or a setting is changed while connected | the new `Plan` is applied over a hold, so the rules are never off between two tunnels ([06](06-client-os.md), section 6.5) |
| The helper restarts | it blocks again from its journal for the whole ten minutes, whatever the machine's setting. A clock that was already running goes on with the time left |
| The machine sleeps and wakes, or changes network | the rules stay, and the tunnel heals ([06](06-client-os.md), section 6.7) |
| **The person signs out, or removes the account, with the VPN on** | **open: the owner's to decide.** Nothing here settles it |

## 24.4 With "Only these networks"

- With the kill switch on, traffic to the chosen networks waits when the VPN is gone, and
  **nothing else is touched**. That holds after the agent stops too, for the helper's same ten
  minutes.
- The agent's own connections stay reachable, to an address inside a chosen network as well.
- **Looking up names is not protected in this mode.** The system's resolvers are not changed,
  so names are looked up outside the VPN while it is up and while it is blocked. A lookup sent
  to a resolver that is inside a chosen network waits like any other traffic there. The page
  says so, and its switch and the menu bar panel name the networks, never "internet"
  ([10](10-ui-ux.md), section 10.2).
- A network of the machine's own that lies inside a chosen network is blocked with it, not
  carried and not left open. That is the overlap the person continued past
  ([06](06-client-os.md), section 6.3).
- **The bypass list has nothing to add.** It acts only with "All traffic"
  ([22](22-bypass-list.md), section 22.5). Here, what is not a chosen network is never blocked.

## 24.5 An unattended machine

Keys in `[client]`. None has a default, and they replace `on_agent_gone`.

| Key | Value | Rule |
|---|---|---|
| `kill_switch` | `"on"` or `"off"` | required. It means what the page's switch means |
| `when_agent_stops` | `"hold"` or `"restore"` | required with the kill switch on. With it off the key is refused, and the error says to remove the line. It covers one event only: the agent itself stopping. `"hold"`: the helper blocks for ten minutes, then restores. `"restore"`: the helper restores at once, **and traffic then leaves outside the VPN**; its log says so in one line. The page never offers `"restore"` |
| `on_overlap` | `"continue"` or `"stop"` | [23](23-bypass-list-in-use.md), section 23.3 |

- **The limit of section 21.3 applies as on any machine.** Afterwards an unattended client
  opens its tunnel again when the session returns ([21](21-without-the-workspace-server.md),
  section 21.4).
- **`on_overlap = "stop"` with a tunnel up.** The tunnel ends. With the kill switch on the
  agent does not leave at once: it keeps its connection to the helper, and with it the block,
  for ten minutes; then it turns the VPN off and ends with status 1. With the kill switch off
  nothing is blocked and it ends at once. A node that also relays VPN does not end: it goes on
  running and relaying, and logs one error. The tunnel stays off until the agent is started
  again, and turning the VPN off ends the block early.

## 24.6 The helper's part

- **While the agent is connected,** it reports to the helper how long the workspace has been
  out of reach. The helper counts the ten minutes and lifts the block itself, so the limit
  holds when the agent is gone or hangs.
- **A connected agent that falls silent starts the clock too.** The agent reports every 5
  seconds, from the tunnel's own loop. After 30 seconds without a report the helper starts its
  clock, counted from the last report and not from the thirtieth second. Time the machine was
  asleep does not count towards the 30 seconds. A later report ends this clock only if it says
  the workspace is in reach. This holds on every machine, an unattended one with
  `when_agent_stops = "restore"` included: that key covers only the agent stopping (section
  24.5).
- **When the agent's connection closes,** `when_agent_stops` decides. With `"hold"`, which is
  what the page always means, the helper's ten minutes start. With `"restore"` it restores at
  once.
- **A running clock is not stopped or set back** by a greeting, or by an agent that asks for
  the block again. An agent that starts during a hold greets the helper before its first
  connection, asks for the block, and inherits the time left: the greeting says how much, and
  the agent takes it as its own limit for the workspace being away. The clock ends early only when
  the agent reports that the workspace session is really back, when a new tunnel is applied,
  or when the VPN is turned off. Otherwise an agent that keeps crashing would block for ever.
- **A helper that restarts** blocks for the whole ten minutes, whatever the setting. A clock
  that was already running goes on with the time left.
- **"Turn VPN off" is honoured in every state,** and from every version of the agent.
- **The person can always turn the block off without the agent,** when it is dead or hangs,
  with one documented command. On every system it is the installed agent's own program, run
  by hand, so the helper's caller check admits it as it admits the agent
  ([06](06-client-os.md), section 6.1). The helper keeps, with the block, the user who turned
  the VPN on. It takes the command from that user and from an administrator, and refuses every
  other user of the computer. It is never answered "busy", also while a hung agent holds its
  connection. The command only lifts: it cannot start or change anything. A VPN turned off by
  the command stays off after an agent restart. The documentation names the command, and on
  Linux so does the text of the Blocked state ([10](10-ui-ux.md), section 10.4).
- **The helper says when it lifts.** It tells a connected agent, which shows the state and
  raises the notice. Where the agent cannot take the message, the helper's log says so. An
  agent that returns, started again or answering again, asks the helper for the state before
  anything else. So the page never says "Blocked" when nothing is blocked, nor the reverse, and
  one notice says why the block ended.
- **The notice that a block ended is kept until a listener takes it, and is given once.** If
  the VPN or a block is back by then, it is titled "VPN was off for a while" and reads
  "Blocking ended for a while because {reason}. Traffic could leave without the VPN. The VPN
  is on again.", or, where a block is back, with "Blocking is on again." as its last sentence.

## 24.7 Two proofs before the release

Both are on the list of [16](16-phasing.md), section 16.3.

**1. In CI: the kill switch with everything through the VPN.** The real agent, helper,
workspace server and exit in namespaces, "All traffic", the kill switch on. A canary is sent
the whole time to a host that is not through the tunnel, and the capture is taken on the
physical side, outside the client's namespace.

| It shows | By |
|---|---|
| No ending leaks | each row of 24.2 and 24.3 that a namespace can make: no canary packet on the physical side |
| Each lift lifts, and only then | off, a pause and its end, and the limit in both forms: the canary is seen again afterwards and not before |
| A real return clears the deadline | the workspace lost, back, and lost again: the second absence gets its full limit |
| No end time while the workspace is up | the exit stopped for longer than the limit, the workspace reachable: still blocked, and the tunnel returns when the exit does |
| The helper's clock | an agent that starts again and again during a hold does not move its end; the report of a session that is back ends it |
| An agent that hangs | the agent stopped with SIGSTOP, its connection open: the helper's clock starts after the silence of section 24.6, counted from the last report; the canary is seen again at that limit and not before |
| An agent that is killed | the helper holds from the moment the connection closed: the canary is seen again at the limit and not before |
| An agent back after the helper lifted | a stopped agent continued, and a killed one started again: each asks the helper for the state first; its state says the block ended and why, never "Blocked"; one notice is raised, not two |
| Turning off with a hung agent | the documented command, from the user who turned the VPN on, while the agent is stopped: the canary is seen again at once, and the helper does not answer "busy"; with nothing blocked the command changes nothing |
| Turning off as a second user | the same command from another user of the machine is refused, and the block stays; an administrator's is taken |
| The notice | each lift the person did not click raises it; an unattended client logs it |
| Chosen networks | section 24.4: the chosen network waits, another destination and a name lookup still leave |

Controls, each shown red once: the hold turned into a restore; a catch-all that lifts for an
ending nobody placed; a restore between two tunnels; a deadline kept across a real return; a
clock that a greeting or a new request for the block sets back; the limit applied while the
workspace is up; a helper with no clock for a silent agent; a clock counted from the end of the
silence instead of the last report; an agent that returns without asking the helper for the
state; a command answered "busy" while an agent holds the connection; a command taken from any
user.

**2. On a real desktop, by hand, recorded.** No automated test covers a real sleep and wake, a
real change of network, or the first-run approval, so this run is their only proof, and it is
repeated for every release that changes the helper. It needs the owner's agreement on the
machine: one that is not in daily use, and that can be reached some other way than the network
under test, because a block must not cut off whoever runs it.

The evidence is a capture taken on the network, outside the machine. The machine's own report
does not count. What the run must show:

| Step | It shows |
|---|---|
| Install, approve, connect | the approval is asked once; an outside service sees the exit's address; names are answered by the granted resolver |
| The exit is stopped for 12 minutes, then started | blocked the whole time, past the limit: nothing reaches the canary; a device on the local network still answers; the tunnel returns by itself |
| The agent is quit, killed, and replaced by an update | still blocked each time; the tunnel returns when the agent does |
| The workspace is made unreachable for 12 minutes | blocked for ten, then the notice, and the internet is back |
| The same for 5 minutes, twice | the tunnel returns each time, and the second absence starts a new ten minutes |
| Sleep for 1 minute and for 15, lid closed | on waking, nothing leaves outside the tunnel before it is up; a deadline that passed during sleep is honoured |
| Wi-Fi to another Wi-Fi, to cable, to a phone's hotspot | nothing leaves outside in between; the bypass routes follow the new gateway |
| A network that needs a sign-in, and one that overlaps the tunnel's addresses | the sign-in state with its pause; the overlap question |
| *Turn VPN off* and *Pause* in each blocked state | the internet is back at once; after a pause the block returns in five minutes |
| A restart while blocked, and one with the VPN off | blocked after the first until the agent is back or the limit passes; after the second, routes, DNS and rules equal the snapshot taken before the run |

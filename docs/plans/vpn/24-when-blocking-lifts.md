# 24. When blocking lifts

"Block internet if the VPN drops" is on by default ([10](10-ui-ux.md), section 10.2). This file
is the whole rule for it, decided on 2026-12-27: when the block begins, the only things that
lift it, and what every other ending of a tunnel does. The firewall that does the blocking is
in [06](06-client-os.md), section 6.5; the helper's hold in [12](12-robustness.md), section
12.3; the workspace out of reach in [21](21-without-the-workspace-server.md).

## 24.1 The rule

**The block begins when a tunnel's rules are first in force.** Before that nothing is blocked. A
first start that fails leaves the machine as it was, and the page says that the VPN is off and
"You are not protected."

**From then on, with the kill switch on, the block stays until the VPN is back or the person lifts
it. Nothing else does, and no time ends it:**

| What lifts it | How | How the person knows |
|---|---|---|
| The person turns the VPN off | at once; the machine is put back | they did it |
| The person pauses it | for five minutes at most; then the tunnel is back, or the block is | the pill counts down |

- **No time limit, whatever the cause.** Decided by the owner on 2026-12-27. The VPN server cannot
  be reached, the workspace cannot be reached, a server answers and is not confirmed, Citadel
  stopped or hangs, the computer restarted: blocking stays on until the VPN is back or the person
  turns it off.
- **If the rules are gone and nobody lifted them,** another program of an administrator's took them
  away. The agent finds that out at its next word with the helper, the page says "The VPN stopped
  on this computer, and Citadel could not find out why.", and a native notice says that traffic
  leaves without the VPN.
- **Turning the kill switch off while it blocks** lets go at once, also while the workspace is
  out of reach and no tunnel can be made. Until the helper has confirmed it, the page claims
  neither that something is blocked nor that nothing is.
- **A page with no signed-in account** can see the block, and end it where the agent admits only
  connections of its own user. Where it does not check that, another person of the computer may
  be asking: the agent refuses and names the command that turns the VPN off.
- **With the kill switch off** none of this applies. When the tunnel stops, the rules and routes
  are removed and traffic flows normally, as the page says. A connected agent that falls silent
  is section 24.6's.

## 24.2 Every other ending keeps the block

The tunnel stopped carrying and the person did not turn it off: the block stays and the state
says why. *Turn VPN off* and *Pause for 5 minutes* are offered beside
the state's own action ([10](10-ui-ux.md), section 10.4).

| The tunnel stopped because | Also decided |
|---|---|
| The workspace cannot be reached, or a server answers for it that is not confirmed | the tunnel returns by itself with the session ([21](21-without-the-workspace-server.md)); after another key than the known one only the person turns it on again |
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
change the rule: tried again or not, the block stays (section 24.1).

**One function, no default case.** The agent places every ending a tunnel can have as *keeps
blocking* or *lifts*, in one function with no catch-all. A new ending does not compile until
someone has placed it. Today's endings: refused when asked (not offered, not for you, over the
limit, closing, could not check); closed by the exit (stopped, no longer offered, path too
narrow, over the limit, not for you, could not check); the grant changed; the path too narrow;
the path refused; lost; retry; unusable. None of them lifts.

**One list of what may lift.** What may lift a block is written once, as one list: the VPN was
turned off; it was paused; or a first start never made a tunnel, where nothing was blocked yet
(section 24.1). Everything else keeps the block, and a reason the list
does not know keeps it too.

## 24.3 What is not a turn-off

| Event | What happens |
|---|---|
| The agent quits, is stopped by the system, or replaces itself in an update | the helper goes on blocking. The agent that starts next brings the tunnel back over the block (section 24.6) |
| The agent gives up on the session, and the account is signed out by it | the block stays. A page with no signed-in account shows it and can end it (section 24.1) |
| The computer that serves the VPN starts its agent again | the block stays. That agent reaches whom it served last, since it holds none of its old connections, and the tunnel is made over the new one |
| The server or a setting is changed while connected | the new `Plan` is applied over a hold, so the rules are never off between two tunnels ([06](06-client-os.md), section 6.5) |
| The helper or the computer restarts | a block goes on from the helper's journal, whatever the machine's setting for an agent that stops. It is there before anyone signs in |
| The machine sleeps and wakes, or changes network | the rules stay, and the tunnel heals ([06](06-client-os.md), section 6.7) |
| **The person signs out, or removes the account, with the VPN on** | **open: the owner's to decide.** Nothing here settles it |

## 24.4 With "Only these networks"

- With the kill switch on, traffic to the chosen networks waits when the VPN is gone, and
  **nothing else is touched**. That holds after the agent stops too.
- The agent's own connections stay reachable, to an address inside a chosen network as well.
- **Looking up names is not protected in this mode.** The system's resolvers are not changed,
  so names are looked up outside the VPN while it is up and while it is blocked. A lookup sent
  to a resolver that is inside a chosen network waits like any other traffic there. The page
  says so, and its switch names the networks, never "internet"; the switch outside the page says
  "traffic" ([10](10-ui-ux.md), sections 10.2 and 10.11).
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
| `when_agent_stops` | `"hold"` or `"restore"` | required with the kill switch on. With it off the key is refused, and the error says to remove the line. It covers one event only: the agent itself stopping. `"hold"`: the helper blocks until the VPN is back or somebody turns it off. `"restore"`: the helper restores at once, **and traffic then leaves outside the VPN**; its log says so in one line. The page never offers `"restore"` |
| `on_overlap` | `"continue"` or `"stop"` | [23](23-bypass-list-in-use.md), section 23.3 |

- **Blocking can last until somebody comes.** With `"hold"` a machine whose VPN does not return
  reaches nothing but its workspace server, for as long as that takes. Nobody is there to turn it
  off, so its log says so at every start, with the command that ends it. A machine that is only
  reached over the network it blocks needs `"restore"`, or another way in.
- **Its tunnel comes back with the session** ([21](21-without-the-workspace-server.md), section
  21.4).
- **`hold_limit_secs` is a retired key.** A file that has it is refused, and the error says that
  blocking has no time limit.
- **`on_overlap = "stop"` with a tunnel up.** The tunnel ends. With the kill switch on the
  agent ends with status 1 and the helper goes on blocking until the VPN is back or somebody turns
  it off. With the kill switch off
  nothing is blocked and it ends at once. A node that also relays VPN does not end: it goes on
  running and relaying, and logs one error. The tunnel stays off until the agent is started
  again, and turning the VPN off ends the block.

## 24.6 The helper's part

- **The block is the helper's, not the agent's.** It is in the firewall and in the helper's journal,
  and it needs neither an agent nor a clock. The helper keeps no time for it, so a clock that is
  set back or forward changes nothing.
- **When the agent's connection closes,** `when_agent_stops` decides. With `"hold"`, which is
  what the page always means, the helper goes on blocking. With `"restore"` it restores at once.
- **A connected agent that falls silent** changes nothing while the kill switch is on. With it off
  the machine would be without a working tunnel and without its own network: the agent says that it
  is there every 5 seconds, from the tunnel's own loop, and after ten minutes without a word the
  helper puts everything back. The notice then says that the VPN stopped. Time the machine was
  asleep does not count.
- **An agent that starts during a block** greets the helper before its first connection, learns
  from the greeting that it blocks, asks its resolver nothing meanwhile, and asks for the block
  again once it has a session. A connection that only greets changes nothing.
- **A helper that restarts** goes on blocking, whatever the setting, if a tunnel was up or a block
  was on. A turn-off that was under way is finished first.
- **A journal that cannot be read** never lifts a block that is there: it stays until the person
  turns the VPN off, which works from there too.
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
- **On Linux, a block that no agent is there to explain is said by a notification.** The .deb's
  launcher waits for the end of the agent it started. If the helper then blocks and no agent has
  come back, it raises "The VPN is blocking traffic on this computer", with both ways out: open
  Citadel Agent, or "Turn off Citadel VPN" in the applications menu. An agent started in a terminal has no
  launcher, and a computer without `notify-send` shows nothing; the menu entry is there for both.
- **The helper says when it put things back unasked,** which it does for a silent agent with the
  kill switch off. It tells a connected agent, which shows the state and raises the notice. Where the agent cannot take the message, the helper's log says so. An
  agent that returns, started again or answering again, asks the helper for the state before
  anything else. So the page never says "Blocked" when nothing is blocked, nor the reverse, and
  one notice says why the VPN stopped.
- **The notice is kept until a listener takes it, and is given once.** It is titled "The VPN
  stopped" and says why and that traffic leaves without the VPN. If the VPN or a block is back by
  then, it is titled "The VPN was off for a while" and ends "For a while your traffic could leave
  without the VPN. The VPN is on again.", or, where a block is back, "What goes through it is
  blocked again."

## 24.7 Two proofs before the release

Both are on the list of [16](16-phasing.md), section 16.3.

**1. In CI: the kill switch with everything through the VPN.** The real agent, helper,
workspace server and exit in namespaces, "All traffic", the kill switch on. A canary is sent
the whole time to a host that is not through the tunnel, and the capture is taken on the
physical side, outside the client's namespace.

| It shows | By |
|---|---|
| No ending leaks | each row of 24.2 and 24.3 that a namespace can make: no canary packet on the physical side |
| Each lift lifts, and only then | off, and a pause and its end: the canary is seen again afterwards and not before |
| No end time | the exit stopped, the workspace stopped, and the agent killed or stopped with SIGSTOP, each for well over ten minutes: still blocked, and `--turn-vpn-off` ends it |
| The tunnel returns | the exit, the workspace and the agent back after that: the tunnel is up over the block, and no canary was seen |
| A helper that starts again | killed during a block, and started over its journal: still blocked |
| An agent back after the VPN was turned off by hand | a stopped agent continued, and a killed one started again: each asks the helper for the state first; its state says "Off", never "Blocked", and it blocks nothing again |
| Turning off with a hung agent | the documented command, from the user who turned the VPN on, while the agent is stopped: the canary is seen again at once, and the helper does not answer "busy"; with nothing blocked the command changes nothing |
| Turning off as a second user | the same command from another user of the machine is refused, and the block stays; an administrator's is taken |
| The notice | an end the person did not ask for raises it; an unattended client logs it |
| Chosen networks | section 24.4: the chosen network waits, another destination and a name lookup still leave |

Controls, each shown red once: the hold turned into a restore; a catch-all that lifts for an
ending nobody placed; a restore between two tunnels; a block that ends after a time, for a workspace that
is away, an agent that is gone and one that is silent; an agent that returns without asking the helper for the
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
| The exit is stopped for 12 minutes, then started | blocked the whole time: nothing reaches the canary; a device on the local network still answers; the tunnel returns by itself |
| The agent is quit, killed, and replaced by an update | still blocked each time; the tunnel returns when the agent does |
| The workspace is made unreachable for 30 minutes | blocked the whole time, with no notice; the tunnel returns by itself |
| Sleep for 1 minute and for 15, lid closed | on waking, nothing leaves outside the tunnel before it is up |
| Wi-Fi to another Wi-Fi, to cable, to a phone's hotspot | nothing leaves outside in between; the bypass routes follow the new gateway |
| A network that needs a sign-in, and one that overlaps the tunnel's addresses | the sign-in state with its pause; the overlap question |
| *Turn VPN off* and *Pause* in each blocked state | the internet is back at once; after a pause the block returns in five minutes |
| A restart while blocked, and one with the VPN off | blocked after the first until the agent is back or the person turns the VPN off; after the second, routes, DNS and rules equal the snapshot taken before the run |

# 21. Without the workspace server

A tunnel through a member's exit crosses no server, yet it lasts only as long as both ends'
sessions with their workspace server. Measured by the lane that built the exit: the connection
ended 62 seconds after the server was killed. This file says what a tunnel does then. A tunnel
through the workspace server's own exit ends with the server at once, and the rest is the same.

The owner's line under the kill switch rests on it: "If Citadel stops or your workspace can't be
reached, blocking ends after 10 minutes." ([10](10-ui-ux.md), section 10.2). "Citadel stops" is
the helper's hold ([12](12-robustness.md), section 12.3). "Your workspace can't be reached" is
section 21.3 here.

## 21.1 Why a tunnel ends with its server

- A session whose server cannot be reached is healed six times in about a minute. One whose
  server restarted is refused at the first try.
- Then the session ends, and its peer connections end with it, as every peer connection does. So
  an exit never serves for long without its server. An earlier draft let an exit's last answer
  about an account stand for an hour; no connection lives that long.
- **For that first minute nothing has changed for the tunnel.** It runs on the peer connection,
  which is still up, and traffic crosses it. That minute is part of no limit below.

## 21.2 The tunnel comes back by itself

The agent's own reconnect starts when the session ends. When it restores the session, the tunnel
is opened again with nothing asked of the person: the agent waits for the session, then for its
connection to the exit, then asks again. It does not run out of tries while the session is still
being reconnected. Once the session is back, an attended tunnel goes on trying to reach its exit
for up to ten minutes, and then stops with its reason. With the kill switch on it is then
blocked, as the person chose. It is not stuck there: when its connection to the exit comes
back, a blocked tunnel that the member still wants on tries again by itself. A block held for
this reason has no end time: the ten minutes of section 21.3 are for the workspace out of
reach ([24](24-when-blocking-lifts.md), section 24.1).

## 21.3 Blocking ends after ten minutes

With the kill switch on, the block is in force from the moment the tunnel stops carrying. The
agent reports how long the workspace has been out of reach; the helper counts, and lifts at the
limit ([24](24-when-blocking-lifts.md), section 24.6).

- **The block ends when the workspace has been out of reach for ten minutes without a break.**
  Inside them the tunnel comes back by itself. At the limit the tunnel goes off, the machine is
  put back as turning the VPN off puts it, the internet returns, and the person is told why.
  It is one of the three things that lift a block ([24](24-when-blocking-lifts.md)).
- **Counted from the later of two moments:** when the tunnel stopped carrying, and when the
  workspace was lost, which is the session's end less the time its link was healed for. For a
  tunnel lost with its server, that is when the block began. A block that began earlier for
  another reason, such as an exit that stopped answering, still gets its full ten minutes.
- **Only while the workspace is out of reach.** The deadline ends the block while the session
  is away, and at its return. Once the session is back, a tunnel that still cannot reach its
  exit is blocked for that reason, with no limit, as the kill switch says.
- **After the limit the person turns the VPN on again.** It does not come back by itself, even
  when the session does.
- **Why a limit of its own.** The agent's reconnect has limits of its own, and they can be
  longer. The block does not wait for them, or the owner's line would be false.
- **One number.** The limit is the time after which the agent gives up on a server it cannot
  reach. The helper's hold is that value too, taken from it and written nowhere else. So the
  line under the kill switch speaks for both cases with one number, and the page takes it from
  the settings view.
- **A session that really comes back clears the deadline, and the next loss starts a new
  one.** Back means restored and answering, not an attempt. So each absence is bounded at ten
  minutes and their sum is not: a workspace that comes and goes can keep a machine blocked for
  longer in all. The deadline is also dropped when the tunnel carries again.
- **A machine that slept.** A timer can stand still while the machine sleeps. So the deadline is
  a time, and it is read again when the session returns: past it, the tunnel goes off instead of
  opening.
- **If the agent gives up on the session first** and signs the account out, that is not a
  turn-off. The block stays until the ten minutes have passed, and then lifts with the notice.
  What the person's own sign-out does, with the VPN on, is still open
  ([24](24-when-blocking-lifts.md), section 24.3).
- **With the kill switch off** there is no block, so the wait for the session has no limit.
  Traffic goes out normally from the moment the tunnel stops, as the page says, and the tunnel
  is opened again whenever the session returns. Only the try for the exit is bounded, as
  section 21.2 says.

The limit gives up protection for reachability, as the hold does when Citadel stops: after ten
minutes a blocked machine has its internet back, unprotected, and says so.

## 21.4 An unattended client

Nobody is there to turn it on again. So an unattended client opens its tunnel again when the
session returns, even after the limit. Its traffic goes out normally in between, and its log
says so at both moments: when the limit ended the block, and when the tunnel was up again.
Once the session is back it goes on trying for its exit with no end, with the wait between
tries at its cap: nobody is there to press *Try again*.

## 21.5 What the person sees

| When | What |
|---|---|
| The first minute | nothing: the tunnel still carries |
| The session has ended, and the agent is reconnecting | "Reconnecting…", with "Internet is paused." where the kill switch is on, as for any heal ([10](10-ui-ux.md), section 10.4) |
| The tunnel is back | "Connected", with nothing asked |
| The limit passed | the state "{workspace} couldn't be reached for {limit}, so the VPN turned off and blocking ended." with *Try again*; and a native notice, because traffic now leaves unprotected and nobody may be looking at the page: "**VPN turned off**" · "{workspace} couldn't be reached for {limit}. Blocking has ended." |
| The session is back, and the exit is not reached in ten minutes | an attended tunnel stops, with the state that says why its server could not be reached. With the kill switch on it is blocked, and tries again by itself when its connection to the exit returns |
| The agent gave up on the session | the account is signed out, and says why, as it does today. The block stays until the limit, and then the row "The limit passed" applies |

The limit's number comes with the settings view. It is not written into the page.

## 21.6 Two ways to outlast the server

Sized in [16](16-phasing.md), section 16.5, and the owner's to choose: healing a lost server
link for longer, and a peer connection that outlives its session.

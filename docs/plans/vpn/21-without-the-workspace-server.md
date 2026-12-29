# 21. Without the workspace server

A tunnel through a member's exit crosses no server, yet it lasts only as long as both ends'
sessions with their workspace server. Measured by the lane that built the exit: the connection
ended 62 seconds after the server was killed. This file says what a tunnel does then. A tunnel
through the workspace server's own exit ends with the server at once, and the rest is the same.

With the kill switch on, blocking lasts as long as that does: until the tunnel is back or the
person turns the VPN off ([24](24-when-blocking-lifts.md), section 24.1).

## 21.1 Why a tunnel ends with its server

- A session whose server cannot be reached is healed six times in about a minute. One whose
  server restarted is refused at the first try.
- Then the session ends, and its peer connections end with it, as every peer connection does. So
  an exit never serves for long without its server. An earlier draft let an exit's last answer
  about an account stand for an hour; no connection lives that long.
- **For that first minute nothing has changed for the tunnel.** It runs on the peer connection,
  which is still up, and traffic crosses it.

## 21.2 The tunnel comes back by itself

The agent's own reconnect starts when the session ends. When it restores the session, the tunnel
is opened again with nothing asked of the person: the agent waits for the session, then for its
connection to the exit, then asks again. It does not run out of tries while the session is still
being reconnected. Once the session is back, an attended tunnel goes on trying to reach its exit
for up to ten minutes, and then stops with its reason. With the kill switch on it is then
blocked, as the person chose. It is not stuck there: when its connection to the exit comes
back, a blocked tunnel that the member still wants on tries again by itself.

## 21.3 Blocking has no time limit

With the kill switch on, the block is in force from the moment the tunnel stops carrying, and it
stays until the tunnel is back or the person turns the VPN off.

- **However long the workspace is away,** and however often it comes and goes. The tunnel comes
  back by itself with the session.
- **Whoever answers in its place.** A server whose key is not the known one, or that cannot be
  confirmed, counts as the workspace being away. After another key than the known one the tunnel
  does not come back by itself: the person checks first, then turns the VPN on.
- **If the agent gives up on the session** and signs the account out, that is not a turn-off. The
  reconnect's own ten minutes are the session's, not the block's. A page with no signed-in
  account shows the block and can end it. What the person's own sign-out does, with the VPN on, is
  still open ([24](24-when-blocking-lifts.md), section 24.3).
- **With the kill switch off** there is no block. Traffic goes out normally from the moment the
  tunnel stops, as the page says, and the tunnel is opened again whenever the session returns.
  Only the try for the exit is bounded, as section 21.2 says.

This puts protection before reachability: a machine whose workspace is gone is offline until
somebody turns the VPN off, which works without the workspace, the agent and the page
([24](24-when-blocking-lifts.md), section 24.6).

## 21.4 An unattended client

Nobody is there to turn anything on or off. An unattended client opens its tunnel again when the
session returns, however long that takes. With the kill switch on it is blocked in between, and
its log says at the start that this can last until somebody comes. With it off its traffic goes
out normally in between, and its log says so at both moments: when the tunnel went, and when it
was up again.
Once the session is back it goes on trying for its exit with no end, with the wait between
tries at its cap: nobody is there to press *Try again*.

## 21.5 What the person sees

| When | What |
|---|---|
| The first minute | nothing: the tunnel still carries |
| The session has ended, and the agent is reconnecting | "Reconnecting…", with "Internet is paused." where the kill switch is on, as for any heal ([10](10-ui-ux.md), section 10.4) |
| The tunnel is back | "Connected", with nothing asked |
| The session is back, and the exit is not reached in ten minutes | an attended tunnel stops, with the state that says why its server could not be reached. With the kill switch on it is blocked, and tries again by itself when its connection to the exit returns |
| The agent gave up on the session | the account is signed out, and says why, as it does today. The block stays, and the first screen says so with *End blocking* |

## 21.6 Two ways to outlast the server

Sized in [16](16-phasing.md), section 16.5, and the owner's to choose: healing a lost server
link for longer, and a peer connection that outlives its session.

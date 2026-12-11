---
before: 364.88
after: 365.95
---
The page waiting for the session its own in-page agent is still signing in: which session to expect
(expected-session.ts), the repeated claim at startup and after that agent dies (claim-on-start.ts,
follower-session-claims.ts), starting the session again afterwards (activate-after-recovery.ts), and
the notice for a wait that runs out. An open chat's name from the live lists (use-chat-peer.ts) is
measured with it, because the two land as one pull request.

It cannot load later: this code decides, while the page starts, whether a reload stays where it was
or goes to /connect, and it has to be listening before the in-page agent can fail.

With them, the quiet notice for an agent that is back within moments (lib/reconnect/agent-restart.ts,
use-agent-restarting.ts): the banner and the retry dialog are drawn by the shell, and must know of it
as the connection is lost.

The device-pairing fix (#429) lands in the same pull request. Measured together they are 365.90 of a
365.92 budget; 365.95 here leaves ~100 B for the rebuild drift noted at 354.1 in baseline.md.

---
before: 408.99
after: 409.64
---
Two answers the page gives while it opens a session.
An account that is still signed in on the agent and that this browser cannot open asks for its
sign-in. The claim tells that apart from a session another window has (lib/sessions/claim-session.ts),
and the switch and the sign-in form it opens say so (lib/sessions/switch-to-session.ts,
lib/sessions/sign-in-request.ts). The landing page lists these accounts and opens them, so the
answer has to be there before anybody can act.
An agent that turns the page away (close code 4410) is told apart from an agent that is silent
(lib/mobile-onboarding/loopback-probe.ts, agent-presence.ts, transport-choice.ts), other tabs are
told (lib/multi-instance/agent-mode-relay.ts), and the first screen's card and the connection error
name it. The page makes that choice before it has a connection, so it cannot wait for another file.
What could load later: two texts for that agent, the notice's and the dialog's advice to quit it first.
They are on the landing path only because they stand in lib/agent-setup-copy.ts, which the connection
error reads. The dialog itself, the window that lost its session, the Connect page's sentences and the
link to support already load later.
Measured with `npm run build` and `check:bundle` on one machine, one build each: the release with
master merged at 408.99 KB, with both changes at 409.64 KB. The two were not measured apart. The
rebuild of the browser packages leaves their files as they are, so it adds nothing.

---
before: 367.09
after: 367.30
---
Two small changes, measured together with #428 and #430 as they land as one pull request.

A request the agent refuses for want of its session is not shown as a message that failed. The
page asks the agent whether the session is gone, with the check it already uses after a restart
(send-failure.ts, sessions-lost-with-agent.ts), and leaves "Session unavailable to this connection"
to the window that rejoins (ownership-refusal.ts). It runs as answers arrive, so it cannot load later.

The agent's strip publishes its height so that it covers nothing under it (use-strip-height.ts). The
strip is drawn by the shell on every page, the landing page included, which is where it hid the Active
Sessions buttons.

Measured at 367.17 KB; the rest is margin for the next build's noise.

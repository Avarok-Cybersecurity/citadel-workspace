---
before: 411.24
after: 411.98
---
A tab that comes onto the installed agent keeps the sessions it signed in, gives them back after the
agent restarted, and leaves an agent that hangs. What the landing page holds is the part that has to be
there before the first connection: the keeper that waits for that agent
(lib/mobile-onboarding/page-session-keeper.ts), the giving back of both copies
(hand-kept-sessions-back.ts) and the watch that finds the agent again (page-installed-watch.ts).
The sealed store, the giving itself and the silence watch load the first time a tab is on the installed
agent (lib/websocket/on-the-installed-agent.ts).
Measured with `npx vite build` and `check:bundle` on one machine: 411.95 KB, against 419.93 KB with all
of it loaded at once. before is the last entry's after; after is the reading plus 0.03 KB for the build's
jitter.

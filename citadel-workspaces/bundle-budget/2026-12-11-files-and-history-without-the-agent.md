---
before: 373.12
after: 374.62
---
Files and chat history with either agent, and the takeover between them. The page decides which
agent runs its accounts before anything is asked of one, so what that decision needs is on the
path: whether the browser's agent ever kept anything (agent-store.ts), giving back what it did
before the installed agent's client is used (open-agent-client.ts, leader-page-client.ts), and
whether this browser's store could be read (unread-browser-store.ts), which the shell's retry dialog
and offline banner consult as the connection is lost. The history a browser kept is relayed between
tabs from boot (multi-instance/kept-history-relay.ts). Moving the files and the conversations loads
later, with the handover (installed-agent-handover-wiring.ts, return-to-installed-agent-wiring.ts).

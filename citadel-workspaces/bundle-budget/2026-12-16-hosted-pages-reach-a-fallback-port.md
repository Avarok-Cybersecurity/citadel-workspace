---
before: 397.94
after: 398.02
---
A hosted page now reaches an installed agent that took one of its WebTransport fallback ports (a Windows
excluded port range refused its own): the list of those ports (wt-ports.ts, imported from the agent's
wt-fallback-ports.json), the link check that accepts any of them (wt-link.ts), and the stored-hash read
that returns the port the agent last announced on (hash-store.ts storedHashesAmong). It stays eager: the
transport candidates run before the landing page can reach the agent. On origin/release/agent-fixes-1216
(96ff610f1) three builds measured 397.97, 397.99 and just over 397.99 KB (the build's own clock moves the
compressed size); the entry takes the largest, rounded up, plus 0.02 KB for that jitter, as the
2026-12-16 handover entry does.

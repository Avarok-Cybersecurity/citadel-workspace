---
before: 379.32
after: 383.23
---
Agent 0.15.23, measured as one build of the release branch (383.13); "before" is master's recorded
size (baseline.md and the twelve entries, without the drift).

The page reaches the installed agent over loopback WebTransport, pinned by certificate hash, before
it can draw anything that needs the agent: the transport and its frames
(typescript-client loopback-webtransport.js, wt-frames.js), the candidate and readiness logic
(resolve-agent-transport.ts, page-loopback.ts, page-candidates.ts, loopback-probe.ts, wt-probe.ts,
transport-choice.ts, transport-candidates.ts), the pinned hash and its store
(lib/loopback-wt/*), and the fragment the link carries, which is stripped from the address bar on
the first script that runs. The old secure-address bridge stays beside it as the fallback
(loopback-bridge.ts).

The connection states are drawn by the shell as the agent is lost or found, so they cannot load
later either: one state per agent problem (agent-seen.ts, agent-pill.ts, pill-requests.ts,
AgentConnectionPill.tsx, ConnectionRetryModal.tsx), and the connection trace every report carries
(connection-trace.ts, page-diagnostics.ts, boot-report.ts). The detailed problem views already load
later (lazy-connection-problem.ts).

The first screen waits for its accounts before it draws them, so no button moves under a tap
(first-screen-settle.ts, FirstScreenPending.tsx): it is the landing page itself.

383.23 leaves ~100 B for the rebuild drift noted at 354.1 in baseline.md.

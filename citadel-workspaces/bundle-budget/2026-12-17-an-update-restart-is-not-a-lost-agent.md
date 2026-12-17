---
before: 398.17
after: 398.22
---
An agent update this page started no longer reads as an unreachable agent: the transport choice waits it
out (AgentRestartingError, lib/mobile-onboarding/installed-agent-recovery.ts), the leader retries every
RESTART_RETRY_MS while it restarts (lib/websocket/leader-reconnect.ts), and the pill shows "Allow access to
Citadel Agent" at once when Chrome has still to ask (lib/connection-states/agent-pill.ts). All three are
part of the socket gate and the pill, which run before the landing page can reach the agent, so they stay
eager. Measured in one checkout: 398.17 KB with origin/master's src, 398.18 KB with this change; the
pre-push tier's build measured just over the 398.19 KB budget. The entry takes the largest, plus the
0.02 KB jitter the build's own clock adds between builds.

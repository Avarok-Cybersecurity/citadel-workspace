---
before: 399.62
after: 399.68
---
One entry for the release that merges the agent-update restart fixes, relay regions and the relay
flags and addresses. It replaces the update-restart branch's own entry, which was measured against
the master before 0.15.29 (398.17 KB) and so described no tree that exists now.
What reaches the landing page, and why each part cannot load later:
- The update restart: an agent update this page started waits out the restart instead of reading as
  an unreachable agent (AgentRestartingError, lib/mobile-onboarding/installed-agent-recovery.ts), the
  leader retries every RESTART_RETRY_MS while it restarts (lib/websocket/leader-reconnect.ts), and the
  pill offers "Allow access to Citadel Agent" at once while Chrome has still to ask
  (lib/connection-states/agent-pill.ts). All three belong to the socket gate and the pill, which run
  before the landing page can reach the agent, so they stay eager.
- Relay regions, and each relay's flag and address: the network path dialog and the Network settings
  section are lazy chunks, and the flag (lib/country/country-flag.ts, components/network-path/
  CountryFlag.tsx) loads only with them, so none of it reaches the landing page.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile, twice each:
origin/master fc2f85f20 at 399.61 and 399.62 KB, the merged release branch at 399.64 and 399.66 KB.
The entry takes the larger of each, and the merged figure plus 0.02 KB for the build-clock jitter
the 2026-12-16 handover entry describes.

---
before: 399.62
after: 400.48
---
One entry for the release that merges the agent-update restart fixes, relay regions, the relay
flags and addresses, the staging deployment and the signed-out silent update. It replaces the
update-restart branch's entry, measured against the master before 0.15.29 (398.17 KB), the staging
branch's entry (399.63 to 400.37 KB) and the silent-update branch's (399.66 to 399.77 KB), so that
one measured figure describes the tree that ships.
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
- The staging deployment: lib/deployment/page-meta.ts gives every hosted address (workspace-address.ts,
  the slug's host, admission copy, the agent's run command) the page's tenant domain instead of a
  production constant, and the landing page resolves addresses before any route loads. The "Staging"
  banner (components/deployment/StagingBanner.tsx) is mounted above the routes so it shows on every
  screen of staging. The staging password field and its SHA3 code load with /create.
- The signed-out silent update: with nobody signed in, a newer build is taken without the deploy
  banner (lib/pwa/silent-update.ts). Only the router installed in watchThisBuild before any notice can
  be raised stays eager, plus the dynamic import of its page side (silent-update-page.ts, its own
  chunk): a notice raised before the router existed would have been the banner.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile, twice each:
origin/master fc2f85f20 at 399.61 and 399.62 KB; the release branch with all four merges at 400.46
and 400.45 KB. The entry takes the larger master figure, and the merged figure plus 0.02 KB for the
build-clock jitter the 2026-12-16 handover entry describes.

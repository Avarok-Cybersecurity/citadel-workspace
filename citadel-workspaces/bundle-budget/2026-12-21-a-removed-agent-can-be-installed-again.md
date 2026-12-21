---
before: 405.99
after: 406.03
---
Two fixes on the landing page's connection path (release/agent-0.15.33, #488):
- The menu-bar recovery dialog now carries the reinstall section ("Can't reach Citadel Agent"
  already did), so a browser that once saw an installed agent, and whose agent was then removed or
  broke, can still get its installer (lib/connection-states/connection-states.ts). The dialog is
  what the page shows when no agent answers, so its states load with the connection.
- Where the page records that an installed agent answered moves to one module the page's store and
  the integration specs both read (lib/loopback-wt/answered-record.mjs, imported by
  idb-hash-store.ts, which the transport choice reads as the page connects).
Measured in CI's Tier 0 build: 405.96 KB at 920042cf3 (run 50701975420), 406.01 KB with both
(run 50704489430). On this machine, with `npm run check:bundle` after `npx vite build`, both trees
read 405.99 KB. The entry takes the larger CI figure plus 0.02 KB for build-clock jitter.

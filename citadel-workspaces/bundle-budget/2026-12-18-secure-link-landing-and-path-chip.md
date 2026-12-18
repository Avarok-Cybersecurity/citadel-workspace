---
before: 400.46
after: 401.31
---
A secure link clicked inside the app now opens what it points at, and the chat header's network
chip no longer disappears after a reconnect.

What reaches the landing page, and why each part cannot load later:
- Catching a secure link in the address (lib/share/use-secure-link-in-address.ts, mounted in App.tsx
  inside the router). A link clicked in a chat goes through the router to `/?redirect=…`. The capture
  that ran only at boot (main.tsx) never saw it, so the account picker sent the reader to their last
  chat. The catcher must watch every navigation from the first render, so it stays eager. It also
  carries the in-place opener resolvePendingRedirectInPlace (lib/share/resolve-here.ts) and the
  pending-link subscription (lib/share/pending-redirect.ts), which the sign-in hook reads.
  The resolver, its target rules and the secure-links API stay dynamic imports, as before.
- Recording a recovered path (P2PAutoConnectService.recordPath, lib/p2p-auto-connect-service/service.ts).
  The service is a singleton the landing page already loads. The recovery that calls it
  (recover-route.ts) and the topology request (lib/network-path/wiring.ts) load with the chat.

The workspace-link preview card (WorkspaceLinkCard.tsx, lib/share/workspace-link-card.ts) loads with
the chat bubbles, not the landing page.

Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile, twice each.
origin/master 9738abcc8 measured 400.43 and 400.46 KB; this branch measured 401.29 and 401.26 KB.
The entry takes the larger master figure, and the larger branch figure plus 0.02 KB for build-clock
jitter.

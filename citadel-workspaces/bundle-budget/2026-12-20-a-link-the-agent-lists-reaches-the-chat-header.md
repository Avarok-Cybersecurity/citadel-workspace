---
before: 403.35
after: 403.43
---
The chat header's "connected" changed only on the connect and lose events. A link the agent held
that the page had not seen was merged into the page's map without either event, so the header said
"Offline · Not connected" while the network path dialog said the relay was in use.
lib/p2p-auto-connect-service/polling.ts now emits AGENT_LISTED_LINK for a link it did not know, and
event-handlers.ts treats it as a connection success. Both modules belong to the auto-connect service,
which starts with the session before any route loads, so they stay eager: a header that is wrong
until a lazy chunk arrives is the bug itself.
Measured with `npm run build && npm run check:bundle`, same machine and lockfile, twice each: the
release branch with the two files as on origin/master fbe928a78 at 403.33 and 403.35 KB; with
them changed at 403.37 and 403.41 KB. The entry takes the larger master figure, and the larger
branch figure plus 0.02 KB for the build-clock jitter the 2026-12-16 handover entry describes.

---
before: 400.51
after: 400.71
---
The relay lookup now records its last answer per session (lib/ice-servers/relay-lookups.ts), and the
real port throws typed timeout and lost-connection errors (lib/ice-servers/workspace-port.ts), so the
Network path dialog can say why a session has no relays ("Relays unavailable: relay list could not
be fetched (timed out 60 s ago)") instead of showing nothing.
Why it cannot load later: the lookup runs when the leader first connects a session to a peer
(lazyTurnSource, wired in lib/websocket-service/module-init.ts), before any dialog is opened, and the
answer it records is the one the dialog later shows. A recorder loaded with the dialog would have
missed every lookup made before it opened. The store holds kinds and times only, never a credential;
the wording (lib/network-path/relay-availability.ts) and the panel line load with the dialog's lazy
chunk.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile: the parent
66bab3b3c at 400.51 KB, this change at 400.69 KB; the entry adds 0.02 KB for build-clock jitter as
the 2026-12-16 handover entry describes.

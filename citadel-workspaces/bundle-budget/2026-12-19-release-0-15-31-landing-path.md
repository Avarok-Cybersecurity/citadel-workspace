---
before: 400.46
after: 405.51
---
One entry for the 0.15.31 release branch. It replaces the operator dashboard and unread branches'
combined entry (400.45 to 401.13 KB), the secure-link branch's (400.46 to 401.31 KB), the
one-way-audio branch's (400.51 to 403.95 KB) and the second WebTransport edge branch's (400.51 to
400.71 KB), so that one measured figure describes the tree that ships.
What reaches the landing page, and why each part cannot load later:
- The /operator route (feat/operator-dashboard): its path in app-route-paths.json, its tab title in
  DocumentTitle.tsx, and the lazy import and <Route> in app-routes.tsx. The page, its charts and
  the agent port load only when /operator opens.
- Notices read with their messages (fix/unread-ssot): the read sources' registry and derivation
  (lib/notification-service/notice-reads.ts) and its two sources, imported by the notification
  service, which is eager because the Active Sessions strip on the landing page shows each
  session's derived unread count; of withdrawing a read OS notice, only os-withdraw.ts readSince
  and os-tag.ts are eager.
- Catching a secure link in the address (fix/secure-link-landing-and-badge,
  lib/share/use-secure-link-in-address.ts, mounted in App.tsx): a link clicked in a chat goes
  through the router, so the catcher watches every navigation from the first render. It carries the
  in-place opener and the pending-link subscription the sign-in hook reads. Recording a recovered
  path (P2PAutoConnectService.recordPath) is in a singleton the landing page already loads.
- The call health counters and the many-channel microphone fix (fix/one-way-audio): the counters
  every call keeps from its first frame (lib/call/call-media-stats.ts, call-health.ts,
  components/call/call-health-deps.ts, call-playback.ts) are built with the call manager when the
  call runtime starts; the heartbeat's optional `media` report and its reader (types/call-signals.ts)
  run for every call; the downmix (lib/call/audio-downmix.ts, audio-send.ts) sits in the send
  encoder; the busy rule (lib/call/held-call.ts) and notice (components/call/busy-notice.ts) run
  when an invite arrives, which can be on the landing page; CallDock.tsx and ScreenShareView.tsx
  change class strings only. The readout itself is a lazy chunk loaded only while a call is live.
  Moving the counters behind the runtime's first call is the way to give these bytes back.
- The relay lookup's recorded answer (feat/wt-edge-relays-2, lib/ice-servers/relay-lookups.ts and the
  typed errors in workspace-port.ts): the lookup runs when the leader first connects a session to a
  peer, before any dialog opens, so a recorder loaded with the dialog would miss it. The wording
  (lib/network-path/relay-availability.ts) loads with the dialog's lazy chunk.
Nothing else here reaches the landing path: the relay IP popover and the WebTransport badge load
with the network path view, the workspace link card and the transfer card states with the chat,
and the reattach, TLS and transfer scheduler changes are Rust. The figures agree: the three replaced
entries add 0.68, 0.85, 3.44 and 0.20 KB (5.17 KB), and the merged tree grew 5.03 KB.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile, twice each:
origin/master 9738abcc8 at 400.43, 400.44, 400.45 and 400.46 KB across this branch's measurements;
the release branch with every fold (operator, unread, reattach integrity and v3, lighthouse, relay
IPs, secure links, transfer, WebTransport edge and its second part, one-way audio) at 405.49 and
405.47 KB. The entry takes the
largest master figure, and the merged figure plus 0.02 KB for build-clock jitter.

---
before: 400.46
after: 403.33
---
One entry for the 0.15.31 release branch. It replaces the operator dashboard and unread branches'
combined entry (400.45 to 401.13 KB), the secure-link branch's (400.46 to 401.31 KB), the
one-way-audio branch's (400.51 to 403.95 KB) and the second WebTransport edge branch's (400.51 to
400.71 KB) and the call-handover follow-ups' (403.90 to 404.16 KB), so that one measured figure
describes the tree that ships.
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
- What fix/one-way-audio needs before any call exists: the busy rule (lib/call/held-call.ts) and
  notice (components/call/busy-notice.ts), which run when an invite arrives, possibly on the landing
  page; the heartbeat's optional `media` report and its reader (types/call-signals.ts) and the
  liveness binding's use of it, which the signal handler runs for every call; and the registry of
  the <audio> element each peer plays in (components/call/call-playback-elements.ts), which the
  always-mounted CallAudioHost writes. The health counters themselves (call-health.ts,
  call-media-stats.ts, call-health-deps.ts) and the playback reader with the audio graph and codec
  table it imports load with the call machinery (use-call-runtime.ts ensureManager), and the readout
  only while a call is live. That branch's own entry added 3.44 KB; with those moved behind the
  call it is 1.14 KB (401.96 KB on this branch before the fold, 403.10 after).
- The call-handover follow-ups (fix/call-handover-followups): the busy notice's "Switch to this
  call" and its switch (busy-notice.ts, use-switch-to-caller.ts), since an invite can arrive on the
  landing page and the provider that starts the call-back is mounted above the router; and the
  catch-up after a leader handover (lib/agent-conversations/bind-agent-conversations.ts,
  lib/file-transfer/agent-held-sync.ts), bound when the session starts, before any route.
- The relay lookup's recorded answer (feat/wt-edge-relays-2, lib/ice-servers/relay-lookups.ts and the
  typed errors in workspace-port.ts): the lookup runs when the leader first connects a session to a
  peer, before any dialog opens, so a recorder loaded with the dialog would miss it. The wording
  (lib/network-path/relay-availability.ts) loads with the dialog's lazy chunk.
Nothing else here reaches the landing path: the relay IP popover and the WebTransport badge load
with the network path view, the workspace link card and the transfer card states with the chat,
and the reattach, TLS and transfer scheduler changes are Rust. The figures agree: the three replaced
entries add 0.68, 0.85, 3.44, 0.20 and 0.26 KB; the one-way-audio fold, made lazy here, adds 1.14
of its 3.44, and the merged tree grew 2.85 KB.
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile, twice each:
origin/master 9738abcc8 at 400.43, 400.44, 400.45 and 400.46 KB across this branch's measurements;
the release branch with every fold (operator, unread, reattach integrity and v3, lighthouse, relay
IPs, secure links, transfer, WebTransport edge and its second part, one-way audio, the call health
made lazy, call-handover follow-ups) at 403.30 and 403.31 KB. The entry takes the
largest master figure, and the merged figure plus 0.02 KB for build-clock jitter.

---
before: 398.17
after: 399.63
---
One entry for the release that merges collapsed call mode, the tab title, the typing bubble, the
group notice title, the relay-naming path report and the network path dialog with its Network
settings tab. It supersedes the five per-branch entries those branches carried, each measured
against a different base, so their sum was not a measurement of any tree; this one is.
What reaches the landing page, and why each part cannot load later:
- Collapsed call mode: the chosen-output store and its setSinkId route (lib/call/audio-output.ts),
  because CallAudioHost mounts app-wide before the landing page; the away-from-the-call strip's body
  (OngoingCallStrip.tsx) is split off and loads only when a call runs away from its header.
- The tab title: the formatter (lib/document-title.ts), the bell's count and the session
  notification hook, since DocumentTitle sits above the routes so every route keeps a title.
- The typing bubble is chat-pane code and loads with the chat; the group notice title
  (lib/group-conversations/group-notice-title.ts) sits with the group notification bindings that
  were already eager.
- The path report reader (parsePeerPathReport) stays eager: PeerConnectSuccess and every path
  change go through it before the chat loads.
- The network path dialog and @xyflow/react are a lazy chunk of their own (about 99 KB), the
  Network settings section is lazy and its icons are their own chunk. What reaches the landing page
  is the global stylesheet: the utilities only these surfaces use add about 0.9 KB gzipped to
  index.css (Tailwind emits one stylesheet).
Measured with `npm run check:bundle` after `npx vite build`, same machine and node_modules:
origin/master 0f33d1979 at 398.17 KB, the merged release branch at 399.61 KB. The entry takes the
merged figure plus 0.02 KB for the build-clock jitter the 2026-12-16 handover entry describes.

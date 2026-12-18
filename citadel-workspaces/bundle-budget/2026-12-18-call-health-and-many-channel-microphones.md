---
before: 400.51
after: 403.95
---
The call health readout and the many-channel microphone fix (branch fix/one-way-audio).
What reaches the landing page, and why it is not loaded later yet:
- The counters every call keeps from its first frame (lib/call/call-media-stats.ts, call-health.ts,
  components/call/call-health-deps.ts, call-playback.ts): the call manager is built when the call
  runtime starts, its transport is wrapped by the counter and its heartbeats carry the counts, so
  they are built with it. The readout itself (CallHealthSection, its notice, dialog, hints and
  diagnostics text) is a lazy chunk loaded only while a call is live.
- The heartbeat's optional `media` report and its reader (types/call-signals.ts), which the signal
  handler that runs for every call needs.
- The microphone downmix (lib/call/audio-downmix.ts, audio-send.ts) sits in the send encoder.
- The bounded call dock and shared-screen cap (components/call/CallDock.tsx, ScreenShareView.tsx):
  class strings only, so the chat keeps its room beside a shared screen.
- The busy rule (lib/call/held-call.ts) and the busy notice (components/call/busy-notice.ts) run
  when an invite arrives, which can be on the landing page itself.
Measured with `npm run check:bundle` after `npm run build` on this branch: 403.88 KB against the
400.51 KB budget; the entry adds 0.02 KB for build-clock jitter. Moving the counters behind the
runtime's first call is the way to give these bytes back.

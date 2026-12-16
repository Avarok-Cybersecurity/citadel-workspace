---
before: 398.19
after: 398.23
---
Collapsed call mode (components/call/CallHeaderStrip.tsx): an audio call lives in its conversation's
header, and the speaker it plays through can be chosen where the browser allows it (setSinkId). The
audio elements are mounted app-wide by CallAudioHost, which renders before the landing page, so the
chosen-output store and the setSinkId call it routes through (lib/call/audio-output.ts) stay eager:
deferring them would play the first second of every call through the wrong device. Everything else
moved off the landing path: the away-from-the-call strip is split so its body (OngoingCallStrip.tsx)
loads only once a call is running away from its header, which took this change from 1.75 KB over to
0.02 KB over. Measured 398.21 KB on feat/collapsed-call (local build) against 398.17 KB for the base
in the previous entry; the entry takes 398.21 plus 0.02 KB for build-clock jitter.

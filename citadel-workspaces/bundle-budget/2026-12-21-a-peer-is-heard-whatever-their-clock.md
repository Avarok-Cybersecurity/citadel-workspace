---
before: 406.87
after: 406.92
---
A peer is heard whatever clock stamped their sound (fix/call-audio-local-clock).
No code of this change reaches the landing page: the listener's stamping (lib/call/local-audio-clock.ts,
remote-stream.ts, peer-receiver.ts) is in the call-session chunk, loaded when a call starts. What moves
is the names of the chunks the landing path lists: a changed chunk has a new hash, and the compressed
size of the entry that names it moves by tens of bytes either way.
Measured with `npm run check:bundle` after `npx vite build`: on one machine, the same tree without
this change at 406.88 KB and with it at 406.83 KB; in CI, a branch without it at 406.87 KB and this
one at 406.90 KB, 0.01 KB over a budget of 406.89 that master had come to within 0.02 KB of. The entry
takes CI's figure plus 0.02 KB for the same jitter, so the next change that only renames a chunk is
not refused for it.

---
before: 406.87
after: 406.92
---
The silent-microphone notice and the mid-call microphone list (fix/silent-mic-hint).
What reaches the landing page, and why it cannot load later:
- One device-list function shared by the speaker list and the new microphone list
  (lib/call/audio-output.ts `devicesOf`, which `outputsOf` now calls): the Output control, drawn in
  the call header, already puts audio-output.ts on the landing path. A copy for microphones in the
  lazy chunk would be the same filter twice, so it is shared instead.
Loaded later, and not counted here: the notice and the hint hysteresis (CallHealthSection, already a
lazy chunk), the microphone list (MicrophoneChooser, its own lazy chunk), and the silence rule and
the switch (call-health-deps and call-session chunks). The notice reuses utilities the landing CSS
already has (z-20, not a new z-30; no md:min-h-[36px]), so the landing stylesheet is
byte-identical to master's (index-CLZbI8GR.css in both).
Measured with `npm run check:bundle` after `npx vite build`, same machine and lockfile, two builds
each: origin/master 1a1c49f34 at 406.86 and 406.87 KB; this branch at 406.92 and 406.86 KB. The
entry takes the largest figure of each; in CI the branch measured 406.90 against master's 406.88.

---
before: 411.13
after: 411.24
---
The agent 0.15.40 branch with master fd3887050 merged in, and what the page learned since the last
entry: the sign-in form says what ends a refusal while an account is being reconnected, and leaves by
itself when that account is back (pages/LandingSignIn.tsx, lib/sessions/sign-in-request.ts,
lib/sessions/switch-to-session.ts). The form is the landing page, so it cannot load later.
Measured with `npm run build` and `check:bundle` on one machine, one build: 411.21 KB. The parts were
not measured apart. before is what the entries add up to; after is the reading plus 0.03 KB for the
build's jitter.

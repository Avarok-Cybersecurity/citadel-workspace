---
before: 392.03
after: 393.76
---
"Allow access to Citadel Agent" (owner-approved 2026-12-14), both sizes measured on this machine:
the branch before (392.03) and after (393.76), +1.73 KB.

The agent pill is on every page from the first frame (App.tsx), and its prompt states are now the
allow pill (AllowAccessPill.tsx, allow-access-copy.ts, allow-access.css), fed by one store that folds
the four ways a grant is learnt (lib/loopback-ask/loopback-ask.ts, press-allow-access.ts) and by the
access hook's re-reads on focus and while it waits (use-loopback-access.ts). Those decide, on the
first frame, whether the action is shown at all, so they cannot load later.

What can wait does: the card's block itself (AllowAccessBlock.tsx) is its own chunk, fetched only
where Chrome has still to ask.

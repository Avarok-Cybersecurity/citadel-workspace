---
before: 407.39
after: 407.52
---
What the page does as it picks and opens its connection: it presents the token that holds an open
session (lib/sessions/held-session.ts), reads whether this browser's copy of the accounts was given
to the installed agent (lib/mobile-onboarding/given-copy.ts), says when it goes on from an old copy,
and looks for a recovery that a reload closed (lib/recovery/interrupted-recovery.ts). Each is needed
before anybody can act on the landing page, so none of them waits for another file to load.
Two parts load later in exchange. The recovery form's and console's sentences load with them; the
landing page keeps the one line it shows (lib/recovery/recover-link.ts). The connection dialog's
words about an old copy load with the dialog.
Measured with `npx vite build` and `check:bundle` on one machine: master 32a0c2781 at 407.19 KB, all
of this change before the two parts moved at 408.94 KB, and with them moved at 407.49 and 407.48 KB.
before is the last entry's after; after takes the first reading plus 0.03 KB for the build's jitter.

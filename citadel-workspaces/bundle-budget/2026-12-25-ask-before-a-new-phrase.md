---
before: 407.19
after: 407.39
---
Asking before a new recovery phrase puts two things on the landing path. WorkspaceEventHandler, which
every page mounts, holds the lazy import of the one-line notice and the state that shows it once a
workspace has loaded. The sentences about keeping an old phrase are in lib/recovery/copy.ts, which the
landing page's recovery form already reads. The notice itself, the question before a new phrase and
the question before adding an account again all load only when they are shown.
Measured with `npx vite build` and `check:bundle` on one machine: master 32a0c2781 at 407.19 KB, this
change at 407.36 KB, and 407.38 KB in an earlier build of it. after takes the first reading plus 0.03 KB
for the build's jitter.

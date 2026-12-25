---
before: 407.17
after: 407.27
---
Live audit round 2, all of it in code the landing page already loads. Calling's identity
(use-call-identity.ts) is read by CallLayer, which wraps the whole app so that a call survives
navigation: it now asks the same authority chat does and hears the tab's identity change, instead
of polling the connection alone. The toaster (components/ui/sonner.tsx) is mounted at the root and
gains its desktop offset, which lifts a toast above the composer. Neither can load after the
landing page: one is above the router, and the other shows the landing page's own errors.
Measured on one machine with the same node_modules: bf2ee1c23 at 407.17 KB, this branch at 407.27 KB.

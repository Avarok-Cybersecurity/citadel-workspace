---
before: 413.25
after: 413.76
---
What is typed and not sent is kept on the device, sealed (lib/chat/kept-text). The landing page holds
only what has to be there without a chat: the listener that removes it when an account signs out
(lib/sessions/forget-text-on-sign-out.ts), and the draft store saying that a draft changed, which the
page's own reload already loads (lib/chat/draft-handoff.ts). The keeper, its records and its locks load
with the chats or at the first sign-out, and check-bundle-budget.mjs holds them there.
Measured with `npx vite build` and `check:bundle` on one machine: 413.73 KB. before is what the entries
add up to; after is the reading plus 0.03 KB for the build's jitter.

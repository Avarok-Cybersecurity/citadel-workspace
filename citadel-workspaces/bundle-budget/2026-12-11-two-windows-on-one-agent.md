---
before: 367.38
after: 367.67
---
Five page fixes found by running one installed agent with separate browser profiles, measured
together.

A refused move says what is true (move-refusal.ts, not-joined-copy.ts). The out-of-step strip names
the side to update (types-step.ts). A conversation list refused at sign-up is asked for again
(reset-conversations.ts). The window that opened an account earns its join token
(attach-session.ts). A window moved away stops polling (moved-away.ts, and the gates in the
auto-connect and registration polls).

They run while the page signs in, starts, or polls, so they cannot load after it. The dialogs they
lead to (DetachedNotice.tsx, OpenHereToo.tsx) already load later.

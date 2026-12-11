---
before: 365.95
after: 367.04
---
Two changes landing as one pull request, measured together.

A device added by another one signs in again with its own key: the note that an account has such a
key (device-key-note.ts), the point in the startup claim at which it is used (claim-on-start.ts), and
its one use after the in-page agent was replaced (sessions-lost-with-agent.ts).

A window that lost its session to another one: joining it (join-live-session.ts, attach-session.ts),
telling that refusal from the others (ownership-refusal.ts), and the state behind the notice
(detached.ts, use-detached-window.tsx).

These decide, while the page starts or as a request is refused, what is shown next, so they cannot
load after it. What they lead to does load later: the key sign-in itself (return-with-own-key.ts),
the "Sign in again" form (SignInAgain.tsx) and the notice (DetachedNotice.tsx).

---
before: 413.76
after: 413.96
---
A browser that comes back to the installed agent joins the session another browser has there. What the
landing page holds of it is which agent a token was earned from (lib/sessions/join-token.ts) and the
joining with that token (attach-session.ts, claim-session.ts): both run while the page restores its
sessions, before the first screen is decided.
Measured with `npx vite build` and `check:bundle` on one machine: 413.87 KB, and 415.07 KB
together with the unknown address of 2026-12-27 (1.14 KB of it). before is the last entry's after;
after leaves 0.03 KB over the joint reading for the build's jitter.

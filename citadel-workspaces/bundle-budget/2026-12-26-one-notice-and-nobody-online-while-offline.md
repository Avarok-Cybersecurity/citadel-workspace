---
before: 408.78
after: 409.14
---
One row above the page now decides between being offline, an update and the server's own retries, and
an offline device stops showing its contacts as online. The row is what says "You're offline", also on
the landing page opened with no network, so neither it nor the choice it makes can be fetched when it
is needed; the presence rule is read by the connection code that page already loads. The rest was won
back first: one network listener instead of two, and a shorter follower sync.
Measured with `npx vite build` and `check:bundle` on one machine: master 6d73e4bf0 at 408.78 KB, this
change at 409.14 KB (409.20 KB before the savings).

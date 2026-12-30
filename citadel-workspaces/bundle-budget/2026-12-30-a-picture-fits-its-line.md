---
before: 415.90
after: 416.04
---
A call sends its picture at the size the line takes and starts it again on another path
(lib/call/picture-rate.ts, congestion.ts, send-encoder.ts), and asks for its media session as soon as
there is a path (path-wait.ts). It is in modules the landing page already loads with the connection
layer, because a call can ring there; no module of another surface came onto this path. The new looks
of an app's conversation load with the app, not here.
Measured with `npm run build` and `check:bundle` on one machine, master's app sources against this
branch's: 415.90 KB, and 416.01 to 416.05 KB over four builds of this branch.

---
before: 407.57
after: 407.72
---
The first screen's card and the connection error say that Chrome has to allow access, and what to do when
it was refused. The card is the first thing the landing page draws, and the error is raised by the
connection that page opens, so neither the sentences nor the choice between them can load later.
Measured with `npx vite build` and `check:bundle` on one machine: master 1332fec1b at 407.57 KB, this
change at 407.72 KB.

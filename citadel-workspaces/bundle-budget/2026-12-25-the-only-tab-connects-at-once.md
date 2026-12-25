---
before: 407.18
after: 407.48
---
Two uses of the browser's locks in the tab election, which runs before the first connection and so cannot
load later. They take 2.5 seconds off every launch and reload: a lone tab no longer waits for another to
answer, and tabs that open together claim in turn. Measured on one machine with the same node_modules,
before and after this branch.

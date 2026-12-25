---
before: 407.18
after: 407.42
---
Two uses of the browser's locks in the tab election, which runs before the first connection and so cannot
load later: tabs that open together claim leadership in turn instead of both at once, and every tab is
counted, so that a later release can spare a lone tab the election's wait. Measured on one machine with the
same node_modules, before and after this branch.

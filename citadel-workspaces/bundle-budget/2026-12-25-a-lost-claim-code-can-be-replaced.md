---
before: 407.27
after: 407.35
---
Names, not code: the entry chunk lists every lazy chunk it may load, and asking for a new claim code
adds chunks to that list. None of the feature is on the landing path: the grant, its sealing, the
control-plane client and the ways out of a refusal are in chunks that only the create flow and the
claim dialog open. Measured on one machine with the same node_modules, before and after the feature
on this branch.

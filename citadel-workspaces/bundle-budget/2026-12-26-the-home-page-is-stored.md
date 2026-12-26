---
before: 407.63
after: 408.02
---
The home's stored page (lib/home/stored-home.ts and its device wiring) and the request that reads
it. Signing in happens on the landing page and asks the server what it stores as its first request;
the store has to be listening before that answer comes, or the home would never be asked for. So it
cannot load after the landing page. The page and its editor stay in the Office chunk.
Medians of repeated builds on one machine with the same node_modules: the branch below at 407.63 KB,
this one at 408.01 to 408.03 KB.

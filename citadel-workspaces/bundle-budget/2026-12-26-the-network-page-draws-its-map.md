---
before: 407.56
after: 407.61
---
Settings → Network's map and its details load with that page, and the graph library with the map.
What reaches the landing page is the list of files the lazy routes may ask for, which the entry
script carries, and a few Tailwind classes in the one stylesheet every page shares. The phone sheet,
the rate graph's colours and the map's sizes were moved into the map's own stylesheet first, which
took the growth from 0.22 KB to this. Measured on one machine with the same node_modules:
1332fec1b at 407.56 KB, this branch at 407.61 KB.

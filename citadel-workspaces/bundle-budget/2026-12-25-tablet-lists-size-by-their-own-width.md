---
before: 407.35
after: 407.47
---
Style rules only: the file and people lists size by their own width, which adds container-query classes to
the app's one stylesheet, and the landing page downloads that whole. The landing page's JavaScript did not
grow; the lists and the shared online-count hook are in chunks loaded with their own pages. Measured on one
machine with the same node_modules, before and after this branch.

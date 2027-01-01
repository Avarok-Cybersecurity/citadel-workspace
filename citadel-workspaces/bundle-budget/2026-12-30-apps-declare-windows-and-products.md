---
before: 416.15
after: 416.20
---
The check of a manifest's shape (lib/citadel-apps/manifest/manifest-shape.ts) knows two more things:
the surface `desktop_window` and the fields of `creates`. It is in the connection layer's chunk, which
reads the workspace's answers about apps with the same list of surfaces. The rules for `creates`, the
desktop and the list for "Create File" load later, as before.
Both sizes are CI's, of master's commit and of this branch on it.

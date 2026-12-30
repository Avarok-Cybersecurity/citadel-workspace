---
before: 415.96
after: 416.04
---
The three desktop styles, the picker, the map, the search and the themes page all load with a
space or later: each look is a chunk of its own (about 1.5 KB each, only the chosen one fetched),
the themes page is another (`DeskThemes`), and none of them is on this path. What is: one line in
the recovery registry every page carries (`desktop.theme-refused`, the way out of a refused theme
file), and the one Tailwind stylesheet every page
downloads, which gained the few utility classes these parts use that nothing else did and cannot
be split by surface. Measured with `npm run build` and `check:bundle` on one machine: 415.97 KB,
against a budget of 415.96 KB on the branch this stands on. before is what the entries add up to.
Measured again after master (with #617 and #619 in it) was merged into this branch: 416.01 KB.
Master alone was not measured, so how the 0.04 KB between the two readings divides between
master's own changes and this branch's later ones is not known. after is that second reading plus
0.03 KB for the build's jitter.

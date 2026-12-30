---
before: 415.66
after: 415.89
---
The Desktop, its windows, its look's stylesheet and the icons only it draws load with a space, in
the Office chunk and a chunk of their own (`desktop-icons`); none of that is on this path. What is:
the one Tailwind stylesheet every page downloads gained the utility classes the Desktop's parts
and the full screen bar use that nothing else did (0.28 KB of the 0.37), and it cannot be split by
surface; and three modules already here each gained a few lines: the device-record keys name the
desktops' record, the tab list names the Desktop tab, and the tab memory keeps the tabs a person hid.
Measured with `npm run build` and `check:bundle` on one machine: 415.86 KB, against 415.49 KB on the
branch this stands on. before is what the entries add up to; after is the reading plus 0.03 KB for
the build's jitter.

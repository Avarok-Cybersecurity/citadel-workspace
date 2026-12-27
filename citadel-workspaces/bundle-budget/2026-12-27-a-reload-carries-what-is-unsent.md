---
before: 410.21
after: 410.97
---
The page does not reload over an unsent message, and a reload that must happen carries it. What reaches
the landing page is the reload itself: the registry a chat hands its unsent messages, edits and chosen
files to (lib/chat/draft-handoff.ts), the minute's wait before a reload that cannot be put off
(lib/pwa/last-resort-reload.ts), and the place in the update banner for the chat's note. They cannot load
later because the page's own reload runs when a file of a replaced build is already missing. The messages,
edits, files and the note itself load with the chats, and check-bundle-budget.mjs now holds them there.
Measured with `npx vite build` and `check:bundle` on one machine, master at 7d66deb46.

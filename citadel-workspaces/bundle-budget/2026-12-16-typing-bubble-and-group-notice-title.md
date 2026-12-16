---
before: 398.24
after: 398.26
---
A group message's notification now says who and where ("Ana in Design", owner request 2026-12-16):
the title is built by lib/group-conversations/group-notice-title.ts, and the group's name is read
through a groupName accessor on the group store. Both sit beside the group notification bindings
that useGroupState arms from the sidebar, which were already on the critical path, so the few lines
are eager with them; nothing new was pulled in. The typing bubble itself (TypingBubble,
TypingAnnouncer, lib/chat/typing) is chat-pane code and loads with the chat, not the landing page.
Measured on this branch off feat/tab-title-unread 2a0e1929d: 398.24 KB without the change, 398.26 KB
with it (twice), +0.02 KB.

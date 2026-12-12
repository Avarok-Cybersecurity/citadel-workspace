# Citadel agent: what changed

## 0.15.21

- Fixed: on a phone, a brief loss of network could stop the agent inside the page.
- Fixed: signing out while messages were arriving could leave the account's storage locked. Signing in again hung, or nothing more was stored, until the agent restarted.
- Fixed: a device added by another device signs itself back in after a lost connection, instead of being signed out.
- Fixed: a second window can open an account that was signed in with a security key. It was told the password did not match.
- Fixed: pairing a device again works when it still holds an old copy of the same account.
- Fixed: a sign-in that ran out while the page was closed is reported at once. The page waited about 24 seconds.
- Fixed: raw internal data could appear as a message during a sign-out.
- Fixed: a message could be lost for good after a reload or crash, and every later message in that direction was held back with it. Updating the sender's agent also frees chats an older agent left stuck this way.
- Fixed: a file over about 3 MB that was stored with a colleague opens again. The person holding the file needs this version.
- Fixed: a message sent while the agent was reconnecting was refused as not sent. It is now sent once, in its place.
- Fixed: a contact whose agent lost its stored data (a new install, cleared data, or a new pairing) is heard again. You need this version to hear them.
- Fixed: a queued message the agent can no longer read is no longer dropped without a word. The sender is told to check their recent messages to that person and send again.
- Added: a link in a message shows a card with the linked page's title and summary, for the sender and the people who receive it.
- Added: a group invitation wakes a sleeping device, as a direct message does.
- Added: in a browser without the installed agent, files are sent, kept and passed on as they are with it, and what that browser kept moves to the installed agent when you install it, conversations included.
- Fixed: switching between the installed agent and the one in the browser keeps every conversation whole, and messages still waiting to be sent keep their order.
- Fixed: someone asked to connect while offline finds the request when they next sign in, and a request sent many times shows as one.
- Fixed: what the server held for a member who was offline is read when they sign in.
- Fixed: a group that ends takes its unanswered invitation with it.
- Fixed: a browser can store files larger than 4 GB.

## 0.15.20

- Fixed: in a browser without the installed agent, chat could stop working while messages were being delivered.

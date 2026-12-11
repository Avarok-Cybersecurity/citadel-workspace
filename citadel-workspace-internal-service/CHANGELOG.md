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

## 0.15.20

- Fixed: in a browser without the installed agent, chat could stop working while messages were being delivered.

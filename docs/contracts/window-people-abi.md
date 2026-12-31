# Contract: apps ABI minor 5 — `window.people`

Additive over minor 4: an app built for an earlier minor runs unchanged. The types and their bounds
are `citadel-internal-service/citadel-app-sdk-types/src/calls/people.rs`; this page says what they
are for and what each side may rely on.

## 1. Numbers

| What | Value |
|---|---|
| ABI minor | `ABI_MINOR_PEOPLE = 5` = `ABI_MINOR` |
| Group 23 `window` | 1 `WindowPeople` |
| Event | `AppEvent::People(PeopleHere)` |
| Bounds | `PEOPLE_MAX = 200` people, `PEOPLE_MAX_NAME_CHARS = 128` characters of a name |

## 2. Capability

`window.people`, "See who else is in this window", is asked of the member like any other. Whoever
installs an app that holds it needs `AppInstallAllowMembers`, as for `members.list`: it also names
members.

## 3. The list is the window's

A window of a desktop keeps who else has it open and draws them in its title bar for every app,
whether or not the app asks. An app never says who is there. With `window.people` it may read the
same list (`window::people()`) and is told of each change (`AppEvent::People`, always the whole
list). The list goes on while the app is reloaded or stops, so a new instance reads who is there now.

An app gets, for each other person:

| Field | What it is |
|---|---|
| `id` | the same for this person each time in this install, different in every other. No account, no address: no other call takes it |
| `name` | what the member's own workspace calls them; "Someone" when it has no name for them |
| `kind` | `person` or `bot` |

It does not get the member themself, a username, an account number, since when somebody is there, or
who is in any other window. People come before bots, each as they came.

- **An empty list is an answer.** The window is on a private desktop, on one that is not shared, or
  nobody else is there. The app is not told which.
- **No window, no list.** In a tab, a zone or a page the call is refused `Unavailable("people")`.
- **An older host** refuses a module that imports the group; `AppContext::has_people()` says whether
  this one has it.

## 4. How the windows know of each other

`citadel-workspaces/src/lib/desktop/people/`. A page says which installs it has open before the
person, over the awareness relay of the place's node (`DocumentsRequest::Awareness`). The server
passes that only to sessions that may view the node, stamps it with who sent it, and stores nothing.

- Said: an install's id and for how long it has been open. Never a name, a title, a path, or that
  something else is open.
- Said only of an app installed for everyone who can see the place, on that place's desktop while it
  is shared. A private desktop, one set to Off, a file, a personal app, a window that is put away, a
  page nobody is looking at, and a person who does not show that they are online say nothing.
- Who somebody is comes from the server's stamp and the reader's own member list, not the message.
- A window that is closed says so at once. A page that is lost without a word is gone after two and
  a half of its beats: 20 seconds with up to ten people, 50 at the most.

# Contract: apps ABI minor 2 — `random`, `clock` and `ui.conversation`

Additive over minor 1: an app built for minor 0 or 1 runs unchanged. The types and their bounds
are `citadel-internal-service/citadel-app-sdk-types/src/calls/{system,conversation}.rs`; this
page says what they are for and what each side may rely on.

## 1. Numbers

| What | Value |
|---|---|
| ABI minor | `ABI_MINOR_CONVERSATION = 2` = `ABI_MINOR`; `AppContext::has_conversation()` |
| Group 20 `system` | 1 `RandomBytes`, 2 `ClockNow` |
| Group 21 `conversation` | 1 `ConversationShow`, 2 `ConversationRows`, 3 `ConversationAnswer`, 4 `ConversationHide` |
| Event | `AppEvent::Conversation(ConversationEvent)` |

Groups 17 (identity) and 19 (`fs`, `../rel-1124/fs-abi.md`) stay reserved.

## 2. Capabilities

| Name | Gives | Installer needs |
|---|---|---|
| `random` | up to 4096 bytes a call from the browser's cryptographic generator | `AppInstall` |
| `clock` | milliseconds since 1970 from the computer's clock, and its time zone's distance from UTC in minutes | `AppInstall` |
| `ui.conversation` | the page draws a conversation the app describes, in the app's place | `AppInstall` |

They are asked for in the manifest, listed when the app is installed, and granted by whoever
installs it, as every other. Without the grant a call answers `Refused::Ungranted`.

## 3. The conversation

The app says *what* is shown, never *how*: a `ConversationCard` (one step before there is a
conversation, such as signing in) or a `ConversationView` (who takes part, whom one may write to,
lists beside it), and rows by id. The page keeps the rows, orders them by time and puts them under
their days. What the person does comes back as `Send` or `Action`. The page keeps the text of a
`Send` in the box until the app answers it with `ConversationAnswer`.

What the page guarantees, whatever the app sends:

- **The frame is the page's.** A line above the conversation says "<app's name> · not workspace
  chat" in every state. No row has a member's picture; each has a square machine mark.
- **Text is text.** No links, no formatting. Characters that show nothing or turn the direction of
  writing are written out by their number, such as `[U+202E]`
  (`citadel-workspaces/src/lib/citadel-apps/conversation/visible-text.ts`).
- **Times are the browser's.** An app sends the instant (`at_ms` of a row, an acknowledgement or a
  `ConversationLine`, at the end of its words) and the page writes it as it writes every other.
- **It is not chat.** Nothing of it is in a chat list, in search or in an unread count, and the page
  stores none of it.
- **A field is no password field.** The page itself says so under it.

A call over any bound is refused whole (`Refused::Limit("conversation")`) and changes nothing.

## 4. An app that needs this on an older workspace

- A server or page from this release on says "This app needs a newer version of Citadel Workspace"
  for a manifest that asks for a capability it does not know (`AppsRefusal::NewerWorkspaceNeeded`).
- Releases before it say "The app's description is not valid" for the same manifest: their words
  cannot be changed from here. The app is not installed either way.
- A capability a release does not know refuses the whole manifest, `optional: true` or not, so an
  app that should also run on older workspaces publishes a version for them without it.

## 5. Message size

The most a manifest may ask for in `limits.session.max_msg_bytes` is 1 MiB, as before. The
synchronized.work app asks for 256 KiB instead of 64.

## 6. The look of a conversation (ABI minor 3)

Additive over minor 2: `ABI_MINOR_LOOK = 3`, `AppContext::has_look()`. No new op and no new
capability; `ui.conversation` covers it. Every addition is an optional field that is left out when
unused (`calls/conversation_look.rs`), so an app without a look sends the bytes it sent before, and
a host before minor 3 ignores a look and draws the face plain.

| Field | Gives |
|---|---|
| `ConversationShow.look` | a skin by name (`plain`, `landscape`), a title with one line under it, up to five sections (id, label, an icon by name), which one is shown, `layout` (`notes` or `tiles`), `loading`, and one action offered with the parties |
| `ConversationRow.bot`, `ConversationParty.bot`, `ConversationItem.bot` | the writer or party is a coding agent: a key, and what it says it runs on, or nothing |
| `ConversationCard.guide` | steps, each with lines and a text to copy, and a status: `waiting`, `done` or `late`, with words |

What the page guarantees, whatever the app sends:

- **The skin is the page's.** An app names one; the colours, the landscape, the cards, the icons
  and the marks are drawn by the page from a fixed set (`app-conversation/look/`). An app sends no
  colour, picture, icon, link, HTML or style, and a skin the page does not have is the plain one.
- **The frame stays.** The page's line above the conversation is outside the look.
- **A bot is seen to be one.** A square picture of the page's own, the same for the same key, with
  the page's round mark in its cut corner, and the word "Bot". No round picture.
- **Nothing is claimed for a bot.** Without a claim the page writes "Provider and model not
  stated"; with one, the app's two words beside a neutral shape, never a provider's logo.
- **Loading says nothing.** With `loading` the page draws the shapes of what will come and shows
  neither the parties nor the words for "nothing here".
- **Done is the app's to say.** The page shows a guide's status as sent and never infers one.
- **Choosing a section** comes back as `ConversationEvent::Action { id }` with the section's id.
- Bounds: a title, a label, a key, a provider, a model or a status is a line; a step's text to copy
  is a text; five sections at most, with distinct ids, and `section` one of them. A look over a
  bound refuses the whole `ConversationShow` (`Refused::Limit("conversation")`).
- Readable: every text colour of the skin is 4.5:1 or better on a card at its thinnest over every
  colour of the landscape, and on solid surfaces under `prefers-reduced-transparency`
  (`look/__tests__/the-look-is-readable-on-its-landscape.test.ts`).

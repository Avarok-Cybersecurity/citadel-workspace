# Part 1: the dependency map

Every edge between Docs (and Calendar) and the stack on `origin/master` 0ec2fef8, each with the
file and line that makes it. Paths are relative to the parent repo, except
that UI paths start below `citadel-workspaces/src/` (`lib/...`, `components/...`). Counts were taken with `grep` over the tree and exclude `node_modules`.

## Headline counts

| Edge class | Count |
|---|---|
| Docs' own UI files (`lib/cdoc`, `components/documents`) | 392 (265 + 127; about half are tests) |
| Stack files outside Docs that import it | 67 (37 production, 30 tests) |
| Distinct stack modules Docs' production code imports | 42 |
| Wire request families only Docs uses | 3 (`Documents`, `ChatDocuments`, `DocumentPictures`) + 1 P2P command (`CdocChatSync`) |
| Kernel source files that call `cdoc-crdt` | 2 production (`crdt.rs`, `materialise.rs`) + 3 test |
| Kernel integration tests for the relay | 20 files in `citadel-workspace-server-kernel/tests` |
| Vendored or committed Docs artefacts | 2 wasm (6.2 MB), 2 glue, 5 fonts (2.6 MB), hyphenation patterns |
| CI steps and npm scripts that reach into Docs | 4 validate steps, 4 npm scripts, 3 harnesses, 1 budget list |
| Calendar: stack files outside Calendar that import it | 4 production |

## 1. UI imports: the stack into Docs

Mount points (the places a page, a file or a chat opens a document):

- `components/workspace/WorkspaceView.tsx:24` and `components/workspace/OfflineKeptNode.tsx:10` import `DocumentView`.
- `components/p2p/chat-document/ChatDocumentPane.tsx:10-12` imports `DocumentHost`, `DocumentSource`, `loadCdocRuntime`.
- `components/documents/DocsFileView.tsx:7` (file view) and `components/chat/attachments/ChatFileOpened.tsx:6-7`.
- `components/file-manager/FileManagerContent.tsx:25,35-37` and `components/file-manager/DocsFileScreen.tsx:7-11`.
- Lazy openers: `components/p2p/chat-document/use-chat-documents.ts:12,18`, `lib/document-sync-requests.ts:33`, `lib/p2p/chat-document-inbox.ts:20,27`.

Creation and placement (the tree's "New document" and "New app page"):

- `components/layout/sidebar/use-new-document.ts:11-12`, `components/layout/sidebar/use-new-app-page.ts:14-15`,
  `components/layout/sidebar/HierarchySidebarModals.tsx:11,13`, `components/layout/sidebar/FocusedTree/NodeActionsMenu.tsx:19`.
- `components/p2p/LiveDocumentModal.tsx:18` imports `CitadelAppPicker`.

Side effects other features trigger in Docs:

- `syncForNewReaders` (send this device's held edits when someone new can read a node) is called from
  `components/member/MemberManagementModal.tsx:95`, `components/permissions/use-member-permission-editor.ts:77` and
  `components/share/use-share-launcher.tsx:23`.
- `components/settings/DocumentsOnThisDeviceSection.tsx:6` imports the at-rest switch.

Shared types that live inside Docs but belong to the stack (an inverted dependency: the chat and
the marketplace depend on Docs for them):

| Type | Defined in | Used by |
|---|---|---|
| `Clock` | `lib/cdoc/collab/ports.ts` | `lib/browser-clock.ts:5`; chat transport `node-transport.ts:16`, `node-status.ts:13`, `node-read-cursor.ts:11`, `node-signals.ts:5`; marketplace `ConsentPanel.tsx:9`, `marketplace-types.ts:8`, `use-consent-gate.ts:11` |
| `ChatPeer` | `lib/cdoc/chat/chat-app-ports.ts` | `components/p2p/P2PChat.tsx:22`, `components/p2p/PeerChatTop.tsx:22`; chat transport `peer-transport.ts:8`, `peer-status.ts:7`, `peer-history.ts:11`, `scratchpad-transport.ts:13` |
| `agentLocalDb`, `LocalDbPort` | `lib/cdoc/chat/chat-app-ports.ts`, `lib/cdoc/chat/chat-local-db.ts` | `components/scratchpad/ScratchpadChat.tsx:13`, `lib/scratchpad/scratchpad-blobs.ts:18` |
| `isChatDocId` | `lib/cdoc/chat/chat-wire.ts` | `lib/scratchpad/scratchpad-blobs.ts:19` |
| `LinkState` | `lib/cdoc/collab/ports.ts` | `lib/document-save/save-status.ts:7` |
| `DocumentSessionProblem` | `lib/cdoc/collab/session-errors.ts` | `lib/chat/chat-document-limit.ts:6` |
| file formats | `lib/cdoc/editor/file-formats.ts` | `lib/citadel-apps/docs-file-kinds.ts:11` |

## 2. UI imports: Docs into the stack

Docs' production code imports 42 stack modules. The ones that become ports (part 2) are:

| Stack module (imports) | What Docs uses it for | Port it becomes |
|---|---|---|
| `@/lib/document-save` (24) | AutoSave, held edits, last known access, save status | documents (outbox) + device cache |
| `@/types/cdoc-chat-sync` (22), `@/types/p2p-commands` (4), `@/lib/p2p` (2) | 1:1 chat documents kept in step peer to peer | peer documents |
| `@/lib/workspace-service` (12), `citadel-workspace-client-ts` (11 files) | `DocumentsRequest`, `DocumentPicturesRequest` on the wire | documents, document assets |
| `@/lib/at-rest` (10), `@/lib/value-store` (8), `@/lib/document-replica-cache` (4), `@/lib/live-document-store` (2) | device copies, encrypted at rest when the toggle is on | device cache |
| `@/lib/scratchpad` (8), `@/lib/chat` (7) | documents in the scratchpad and in chats | chat attach |
| `@/hooks/use-permission-result` (7), `@/hooks/use-permission` (1) | the edit gate | permission query |
| `@/lib/citadel-apps` (11) | its own registry entry, opens, file kinds | manifest |
| `@/components/ui` (29), `@/components/layout` (4), `@/components/app-loading` (2) | shadcn controls, chrome, load stages | none: copied into the app (glue stage) or host-rendered `ui` (ABI-1) |
| `@/lib/browser-clock` (6), `@/lib/event-emitter` (6), `@/lib/reconnect` (2), `@/lib/notify-listeners` (2) | time, events, connectivity | intrinsic (AppContext, `Frame`) + a connectivity event |

## 3. Vendored wasm, assets and the bundle

- Binaries committed: `citadel-workspaces/public/cdoc/cdoc_wasm_editor_bg.wasm` (3,873,127 bytes) and
  `cdoc_wasm_pdf_bg.wasm` (2,285,476), pinned by `citadel-workspaces/vendor/cdoc/PROVENANCE.json` to citadel-docs
  4fec991, while the kernel's `cdoc-crdt` is pinned to 5f514c5 (`Cargo.toml:54`): two pins of one repo.
- Glue: `citadel-workspaces/vendor/cdoc` (`cdoc_wasm_editor.js`, `cdoc_wasm_pdf.js`), mounted read-only into the dev
  container at `docker-compose.yml:302-303`, written by `scripts/build-cdoc-engine.mjs` (from citadel-docs CI's build).
- Assets at stable URLs: `lib/cdoc/asset-urls.ts:7-10` (`/cdoc/...wasm`, `/fonts/cdoc/`, `/cdoc/patterns/`).
  Fonts: `citadel-workspaces/public/fonts/cdoc` (Carlito, 2.6 MB). Patterns: `citadel-workspaces/public/cdoc/patterns`.
- Vite: the PWA precaches the shell and the Docs binary together, including `.tex` patterns
  (`citadel-workspaces/vite.config.ts:240-279`); the per-file precache cap was raised and lowered around the Docs
  binary (`vite.config.ts:274-279`); the Docs worker forces ES worker output (`vite.config.ts:527`).
- Budget: `citadel-workspaces/scripts/check-bundle-budget.mjs:296-298,328-330,373-378` names Docs entries and chunks.
- Gate: `scripts/check-ui-mounts-serve-cdoc.mjs` (run at `.github/workflows/validate.yml:1037`) keeps every container
  that runs the UI serving the vendored glue.

## 4. The kernel's use of `cdoc-crdt`: what the server does with document content

Linked by `citadel-workspace-server-kernel/Cargo.toml:49` and the test helper crate
(`citadel-workspace-server-kernel/tests/common/Cargo.toml:21`). The server **stores and relays** the update log and
snapshot, and **reads** the CRDT bytes for four purposes. It never merges an update into a live replica.

| What | Where | Why it needs the CRDT |
|---|---|---|
| Validate | `kernel/documents/crdt.rs:18-22` (`update_writes`), called at `command_processor/documents/append.rs:54` | every operation is decoded; bytes a replica could not apply are refused before they are stored or relayed |
| Bind authorship | `kernel/documents/admission.rs:22-45`, `RESERVED_CLIENT` at `crdt.rs:50` | a CRDT client id is bound to the author CID that first wrote as it; no one may write as another's client id or as the blank base's |
| Check snapshot coverage | `crdt.rs:27-31` (`snapshot_clocks`), called at `command_processor/documents/snapshot.rs:41` and `commit.rs:66` | a snapshot is stored only if its state vector holds every clock the updates it replaces write |
| Compact by itself | `kernel/documents/materialise.rs:19-40`, run at `command_processor/documents/compact.rs:97`, scheduled from `append.rs:75,98` | liveness: once pending bytes pass `compact_at_pending_bytes`, or an append is refused `LogFull`, the server builds the snapshot itself rather than wait on a writer |

The rest of the relay is document-agnostic already: sequencing and the log
(`kernel/documents/log.rs`), keys (`kernel/transaction/documents_store.rs:24-32`, prefixes in
`kernel/documents/address.rs:37,44,49`), limits (`kernel/documents/config.rs`, `[documents]` at
`docker/workspace-server/kernel.toml:188`), rate limiters (`kernel/documents/mod.rs:30-37`), and awareness, which is
relayed opaque and never stored. Pictures are content-addressed blobs gated like their document.

## 5. The wire protocol

- `WorkspaceProtocolRequest::Documents`, `ChatDocuments`, `DocumentPictures` at `citadel-workspace-types/src/lib.rs:581,583,587`;
  responses at `lib.rs:850-853`; dispatched at `kernel/command_processor/async_process_command.rs:1463-1475`.
- `DocumentsRequest` (`Append`, `Pull`, `StoreSnapshot`, `Awareness`) at `citadel-workspace-types/src/documents.rs:30`;
  `DocumentsResponse` at `documents.rs:116`; `DocumentPicturesRequest` at `document_pictures.rs:39`.
- Chat documents are an envelope over the same requests (`chat_documents.rs`), and a chat document's id is
  Docs-branded: `CHAT_DOCUMENT_ID_PREFIX = "cdoc-"` at `chat_documents.rs:29`, mirrored in `lib/p2p/chat-document-id.ts:11`.
- P2P: `P2PCommandType.CdocChatSync` (`types/p2p-commands.ts:47,146`), recognised in `lib/p2p/message-handler.ts:232-235`
  and emitted as `cdoc:chat-command` (`types/cdoc-chat-sync.ts`).
- The agent's VFS migration reads Docs' chat records (`cdoc-chat:<account>:#index`,
  `citadel-internal-service/citadel-vfs/src/migrate/legacy.rs:50,58`).
- Node metadata names the app: `citadel_app` (`lib/citadel-apps/node-app-metadata.ts:24`), v1 `{app: "docs"}` for
  documents, v2 `{app, install_id}` for installed app pages (`lib/citadel-apps/node-app-envelope.ts`).

## 6. Files: `docs-file-open` and the openers

- `components/file-manager/docs-file-open.ts` reads a stored file's bytes through the agent for Docs;
  `components/file-manager/useFileManagerContent.ts:19` wires it.
- Docs is a built-in opener derived from `CITADEL_APPS` (`lib/citadel-apps/openers/built-in-openers.ts:8-13`);
  `CITADEL_APP_IDS = ['docs','pdf','latex']` and `FILE_OPENING_APP_IDS = ['docs']` at `lib/citadel-apps/registry.ts:13,18`.
- What Docs opens is a committed declaration in a manifest's shape: `lib/citadel-apps/first-party/docs.opens.json`
  (`docx dotx odt md txt`, up to 268,435,456 bytes), read by `lib/citadel-apps/first-party/docs-opens.ts:17-21`.

## 7. Permissions

- Server: a page's document needs `EditMdx` to append or snapshot and `ViewContent` to pull or be present
  (`citadel-workspace-types/src/documents.rs:185-193`); a chat document follows the channel, `SendMessages`/`ViewContent`
  (`chat_documents.rs:22,25`); pictures follow their document (`document_pictures.rs`).
- Apps: `documents` is first-party only (`kernel/apps/rules.rs:55`) and needs `EditMdx` of the acting member (`rules.rs:69`).
- **Drift found:** Docs' edit gate asks `EditContent` (`components/documents/use-edit-gate.ts:14`), not the `EditMdx`
  the server enforces. A member holding one but not the other sees an editor the server disagrees with. Step 0 fixes
  it by deriving the gate from the kernel's `required_permission`.

## 8. Chat, collab and assets inside Docs

- `lib/cdoc/chat` (16 files): 1:1 chat documents kept peer to peer, closed-document inbox, agent LocalDB copies,
  two-window coordination (`chat-tabs.ts`).
- `lib/cdoc/collab` (25 files): the server log session, outbox, pacing, presence, cache, denied access, headless sync.
- `lib/cdoc/pictures` (15 files): server pictures, peer-pair pictures, scratchpad pictures.

## 9. Tests and CI gates that reach into Docs

- validate: `check-ui-mounts-serve-cdoc.mjs` (`.github/workflows/validate.yml:1037`); Docs text crispness, Docs pane
  states and Docs scroll frames (`validate.yml:1845,1846,1854`); kernel test binaries sized by `cdoc-crdt` (`validate.yml:1231-1235`).
- npm: `check:docs-crispness`, `check:docs-pane-states`, `check:cdoc-paint-perf`, `check:cdoc-scroll-perf`
  (`citadel-workspaces/package.json:33-34,51-52`); harnesses under `citadel-workspaces/scripts/lib` (docs, bench, polish).
- Kernel: 20 relay tests in `citadel-workspace-server-kernel/tests` plus unit tests beside the modules; Rust 1.99 in the
  server image only because of `cdoc-crdt` (`docker/workspace-server/Dockerfile:32`).
- Integration: specs such as `a-document-opens-after-a-reload-with-no-connection.spec.ts` and
  `a-workspace-docx-opens-and-downloads-as-pdf.spec.ts`; `citadel-workspaces/integration-tests/src/lib/live-docs.ts`.

## 10. Calendar

- Mount: `GLUE_TABS` maps `net.avarok.calendar` to `CalendarMount` (`lib/citadel-apps/first-party/registry.ts:41-43`);
  `mountFor` admits the glue ABI (`registry.ts:17-21`). Ports go through `GlueInstance` and the same Dispatcher as a
  worker's (`lib/citadel-apps/host/glue-instance.ts`).
- Other stack edges: `components/layout/AppLayout.tsx:14` (background reminders),
  `components/settings/NotificationsSettingsTab.tsx:22`, `lib/share/share-target.ts:14` (booking links).
- Code: 215 production files (`lib/calendar`, `components/calendar`), glue in `citadel-workspaces/vendor/calendar`,
  module in `citadel-workspaces/public/calendar`, Rust in `apps/first-party/calendar`.
- Release: signed at deploy (`.github/actions/tenant-worker-deploy/action.yml:65-81`, `scripts/lib/sign-first-party-apps.mjs:31-34`)
  and embedded by `citadel-workspace-server-kernel/build.rs:22` into `first_party_bundles.rs`, provisioned at
  `kernel/async_kernel.rs:956`. A Calendar fix today therefore needs a UI deploy and a kernel deploy.

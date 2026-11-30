# Part 2: the target architecture

## 2.1 Which repo: citadel-docs

**Recommendation: the Docs app lives in citadel-docs, beside its engine**, as a new top-level
`app/` (the module or, in the glue stage, the bundle) with the engine crates unchanged. One repo,
one version, one pipeline: an engine fix and the UI that uses it ship together, and the two pins
of the same repo the stack holds today (the wasm at 4fec991, `cdoc-crdt` at 5f514c5) become one
release tag. The kernel keeps depending on `cdoc-crdt` alone, by tag (2.4).

A separate `citadel-docs-app` repo would add a third pin (app to engine) and a cross-repo bump on
every engine fix, which is the coupling this effort removes. Its one advantage is licence: the UI
code being moved (`lib/cdoc`, `components/documents`) is AGPL-3.0-or-later here, and citadel-docs
is MIT OR Apache-2.0. Moving it relicenses it, which the owner approved (D1, part 5).

The id is `net.avarok.docs`, beside `net.avarok.calendar`. Existing node metadata saying
`{app: "docs"}` is read as that id (part 4, data); nothing is rewritten.

## 2.2 The shape at the end

```
 citadel-docs repo ──tag──> build, test, sign ──> App Registry (catalogue + artifacts, /apps/)
                                                        │ same origin
 page (stack) ── loads signed release ──> worker: Docs module (ABI-1) ── host ports ──┐
       │                                   host-owned canvas, input proxy             │
       └──────────── kernel (stack): app-scoped document relay + DocCodec ◄───────────┘
```

The stack owns: the host (worker, canvas, input proxy, ports, consent), the kernel relay and its
codecs, the registry client, and nothing that knows what a paragraph is. Docs owns: the engine,
the editor, layout, paint, file import/export, its chrome, its perf gates and its tests.

## 2.3 Host ports Docs needs

Each port is a capability group of `citadel-app-abi-1`, versioned by the ABI minor (part 3.3).
Types are given in the ABI's own notation (`abi_types!` in `citadel-app-sdk-types`, ts-rs to
`lib/citadel-apps/sdk/generated`), so one Rust definition serves the guest, the host and the kernel.
"Exists" marks what is already in the ABI; everything else is new.

### P1. `documents` v2: the log relay (replaces the declared, unwired v1 group)

```rust
pub enum DocAddress {
    Node { node_id: String },                       // a page
    NodeChat { node_id: String, doc_id: String },   // a document shared in a node's channel
    Peer { peer_cid: u64, doc_id: String },         // a 1:1 chat document (P8 carries it)
    Local { doc_id: String },                       // the scratchpad: this account only
}
pub struct DocOpen   { pub address: DocAddress }
pub struct DocHead   { pub format: String, pub snapshot: Option<Bytes>, pub upto_seq: u64,
                       pub latest_seq: u64, pub can_write: bool }
pub struct DocPull   { pub address: DocAddress, pub since_seq: u64 }
pub struct DocUpdates{ pub updates: Vec<DocUpdate>, pub more: bool }
pub struct DocUpdate { pub seq: u64, pub author: String, pub bytes: Bytes }
pub struct DocAppend { pub address: DocAddress, pub update: Bytes, pub client_seq: u64 }
pub struct DocSnapshot { pub address: DocAddress, pub snapshot: Bytes, pub upto_seq: u64 }
pub struct DocAwareness { pub address: DocAddress, pub payload: Bytes }   // relayed, never stored
pub struct DocFlush  { pub address: DocAddress }                          // "Save" with AutoSave off
// AppEvent::Doc { address, event: DocEvent }
pub enum DocEvent { Updated(DocUpdate), Compacted { upto_seq: u64 }, Awareness { from: Presence,
    payload: Bytes }, CompactionRequested { pending: u64 }, Held { count: u64 },
    Refused { reason: DocRefusal }, Access { can_write: bool } }
pub struct Presence { pub username: String, pub display_name: String, pub color: u32 }
```

The **host owns the outbox**: `DocAppend` is durable on this device before it returns, queued while
offline or with AutoSave off, and sent by the host. That keeps three stack features working with no
app running: sign-out's "unsynced edits" list, `syncForNewReaders` (which becomes a host call, not a
Docs import), and the reconnect flush. Permissions are the kernel's `required_permission`, never a
copy (the `EditContent` drift in part 1 §7 ends here). Capability: `documents` (first-party only
until D9 opens it), acting member `EditMdx`/`ViewContent` for a page, the channel's for a chat document.

### P2. `documents.assets`: pictures inside a document

`DocAssetPut { address, bytes } -> { id }` (the `sha256-<hex>` content id), `DocAssetGet { address, id }`.
Generalises `DocumentPicturesRequest`; same gates as the document, same uniform `Denied`.

### P3. `cache.device`: offline copies, encrypted at rest when the toggle is on

`CacheGet/CachePut/CacheDelete/CacheList { key }`, namespaced by (app id, account) from the install,
never from the call; backed by the existing at-rest seam (IndexedDB, agent LocalDB), with the
existing optional encryption. Quota from the manifest's `limits.device_cache_bytes`, capped by a host
ceiling (needs D10's number: documents are larger than `storage.local`'s 4 MiB). The host's
Settings section ("documents on this device") lists and clears per app.

### P4. `files` handoff and export

Exists: `AppEvent::OpenFile { name, mime, bytes }`. New: `OpenFileHandle { handle, name, mime, size }`
with `FileRead { handle, offset, len }`, because Docs opens up to 256 MiB and a reply is capped near
1 MiB; `SaveToDevice { name, mime, bytes }` (user gesture required) for PDF/DOCX export; and the
manifest's existing `opens` declaration replaces `docs.opens.json` and `FILE_OPENING_APP_IDS`.

### P5. Presence

Inside P1 (`Awareness`, `Presence`), plus the existing `members.list`. The host stamps `from`; an app
never names who it is.

### P6. `chat.attach`: documents shared in chats and the scratchpad

`ChatAttachDocument { target: ChatTarget, title: String } -> { address: DocAddress }`, where
`ChatTarget = Node { node_id } | Peer { peer_cid } | Scratchpad`. The host mints the id (keeping the
`cdoc-` form for Docs, `<app tag>-<uuid>` for others), writes the chat message that names it, and
counts it against `chat_documents_limit`. Opening a chat document mounts the app with that address.

### P7. Permission query

`PermissionQuery { node_id, permission } -> { allowed: Option<bool>, last_known: Option<bool> }`.
`last_known` is the host's remembered answer for offline (what `last-known-access.ts` does today).

### P8. Peer documents

The 1:1 chat document travels peer to peer today as `CdocChatSync`. It becomes the host's job:
`DocAddress::Peer` appends and pulls go over the P2P session in a new envelope `AppDocSync
{ app_id, doc_id, payload }`, routed to the installed app on the other side; `CdocChatSync` is
decoded as `AppDocSync` for `net.avarok.docs` for a compatibility window (D7).

### P9. ABI minor 2: `canvas.raster`, `input.text`, `clipboard` rich, `ui` controls

See 2.5: these are what Docs' canvas editor needs that ABI-1's canvas lacks.

### P10. Events the stack raises today by importing Docs

`AppEvent::ReadersAdded { node_id }` (member management, share), `AppEvent::Connectivity { online }`,
`AppEvent::SignOutRequested` (the app may flush; the host decides), `AppEvent::AccessChanged`.

## 2.4 The kernel becomes app-scoped and format-pluggable

Part 1 §4 shows the server must read CRDT bytes for four things: refusing damaged bytes, binding
CRDT client ids to authors, checking snapshot coverage and compacting by itself. Opaque relaying
would drop all four: any editor could write as another member's client id, one bad update would
break every reader, and a log no writer compacts would fill. So it stays, but generic:

- `DocumentsRelay` (`kernel/documents/mod.rs`) becomes `AppDocumentsRelay`, keyed by (app id,
  address). `AppsRequest::Call` gains the `documents` group; the old `Documents`, `ChatDocuments`
  and `DocumentPictures` requests become aliases that fill in `app_id = net.avarok.docs`.
- What reads CRDT bytes moves behind one trait in a new crate, `citadel-doc-codecs`, the only crate
  that links `cdoc-crdt`:

```rust
pub trait DocCodec: Send + Sync {
    fn format(&self) -> &'static str;                          // "cdoc-crdt/2"
    fn update_writes(&self, update: &[u8]) -> Result<Clocks, CodecError>;
    fn snapshot_clocks(&self, snapshot: &[u8]) -> Result<Clocks, CodecError>;
    fn reserved_clients(&self) -> &'static [u64];
    fn materialise(&self, base: Option<&[u8]>, tail: &[&[u8]]) -> Result<(Vec<u8>, Clocks), CodecError>;
}
```

- A manifest declares `documents.format`; the kernel installs an app only if it has that codec.
  `opaque/1` is the codec-less format for third-party apps: no authorship binding, no server
  compaction, client snapshots taken on trust from writers, and the log's byte cap enforced.
- **Why not an app-supplied server component?** The hosted kernel is wasm inside a Durable Object,
  which cannot compile wasm it receives at runtime, and R2 already records that the kernel cannot
  run app wasm. A codec therefore ships with the kernel. The cost is bounded: a format change of the
  CRDT (a `doc_version` bump, rare by design) needs a kernel release; editor, layout, paint, import,
  export and UI fixes never do. Decision D6 asks the owner to accept that.

## 2.5 Does Docs' editor fit the worker plus host-canvas model as it is? No.

What ABI-1's canvas offers (`citadel-app-sdk-types` `calls/canvas.rs`): vector commands (rects,
lines, paths, arcs, `FillText` in the host's font), regions for accessibility, at most 512 per frame,
nothing read back, no images. What Docs does today: its own shaper and fonts, glyph outlines from the
engine drawn through a glyph atlas (`lib/cdoc/paint`), pictures, an `OffscreenCanvas` in its own
worker, IME composition and rich paste on the main thread (`lib/cdoc/editor/input`).

Changes, all as ABI minor 2 (additive; hosts at minor 1 keep running older apps):

1. **`canvas.raster`**: `CanvasPresent { ptr, stride, width, height, dirty: Vec<Rect> }`. The guest
   rasterises into its own linear memory; the host, in the same worker, copies the dirty rects from
   the guest's memory into the `OffscreenCanvas` (`putImageData`). No pixels are read back, so the
   no-readback rule holds. Docs moves its atlas and rasteriser into Rust (`cdoc-paint` already owns
   glyph outlines). `CanvasCursor { kind }` sets the pointer cursor.
2. **`input.text`**: the host keeps a focused, invisible text-input proxy on the main thread and
   forwards `AppEvent::TextInput { data, input_type }` and `AppEvent::Composition { phase, data }`;
   the app sends `InputCaret { rect }` so the IME window sits at the caret. `cdoc-edit` already owns
   composition state.
3. **`clipboard` rich**: `ClipboardWrite { items: Vec<{ mime, bytes }> }` and
   `AppEvent::Paste { items }`, mimes from an allowlist (text/plain, text/html, the app's own type),
   behind a user gesture.
4. **`ui` controls**: menus, toggles, selects and colour pickers rendered by the host from data, so the
   ribbon stays accessible and unspoofable; or Docs draws its ribbon itself with regions (D8).
5. **Limits**: the host ceiling is 256 MiB and a 2 s compute budget per call or frame
   (`lib/citadel-apps/host/limits.ts:88-92`). Opening a large DOCX must become incremental
   (import in slices across frames), and the PDF writer either joins the editor artefact or runs as
   a second instance of the same release (a manifest `modules` list). The artefact cap is 8 MiB per
   file (`citadel-workspace-types/src/apps_manifest_check_parts.rs:24`); the two binaries are 6.2 MB
   together, so a multi-file release (part 3.1) is needed either way, also for fonts and patterns.

Until all five exist, Docs runs on the glue stage (part 4, step 5): the same code it has today,
loaded from the registry instead of the bundle, reaching the stack only through P1-P10.

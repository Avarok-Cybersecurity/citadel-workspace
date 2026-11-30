# Part 4: the migration

Each step is one mega-PR per repo touched, ships on its own, keeps master green, and leaves the
product working if the next step never happens. Nothing is deleted until the step that replaces it
has shipped and soaked for one release.

## Order, and why it differs from the suggested one

Suggested: registry and pipeline, host ports, kernel document-agnostic, Docs out of the bundle,
Calendar glue to ABI-1. Kept, with four changes:

1. **A step 0 first.** 37 production files reach into Docs, several for types that are not Docs'
   (part 1 §1). Moving those and adding an import gate costs little and stops the coupling growing
   while the rest happens. It needs no owner decision.
2. **Step 1 proves the pipeline on the two apps that are already ABI-1** (synchronized-work,
   compute-pool), which today ship inside the kernel binary. Lowest risk, and the pipeline is
   exercised end to end before Docs depends on it.
3. **Calendar leaves the bundle before Docs, as runtime glue.** It already reaches the stack only
   through ports (`GlueInstance`), so it proves the runtime loader at a smaller blast radius.
4. **Docs leaves in two moves**: as runtime glue (its code as it is, loaded from the registry), then to
   ABI-1 inside citadel-docs. The first delivers the owner's goal; the second needs ABI minor 2 and a
   rewrite of Docs' paint and input layers in Rust, which is months, not weeks.

Steps 2 and 4 are independent of each other and can run in parallel.

## Step 0: untangle (parent repo only)

- **Moves**: `Clock`, `LinkState`, `ChatPeer`, `LocalDbPort`/`agentLocalDb`, `isChatDocId`,
  `DocumentSessionProblem` and the file-format table out of `lib/cdoc` into stack modules
  (`lib/host-ports`, `lib/chat`, `lib/scratchpad`), every importer updated and nothing
  re-exported from the old paths. The Docs edit gate asks the kernel's `required_permission` (fixes the `EditContent` and
  `EditMdx` drift, part 1 §7).
- **Gate**: a new check that no file outside `lib/cdoc` and `components/documents` imports them,
  except an allowlist of mount points that shrinks to zero by step 6 (a ratchet, like the file-length
  baseline). Negative control: an added import fails it; removing the allowlist entry for a remaining
  mount point fails it.
- **Tests**: existing unit suites; one failing-first test per moved type (the old path's consumer
  compiles against the new module). The edit gate gets a test with a member holding `EditContent`
  but not `EditMdx` (fails first: today it offers editing).
- **Rollback**: revert the PR; nothing persistent changed. **Users see**: nothing, except the edit
  gate now agrees with the server.

## Step 1: registry and pipeline

- **Moves**:
  - `citadel-app-signature` (citadel-internal-service): the countersignature and list signature, and
    one pure `verify_release` that checks authority, then author against the list's recorded key,
    then artefact digests (part 3.2). The kernel, the wasm client and the registry all call it.
  - New repo `citadel-app-registry`: the `RegistryStore` interface, the pure list assembly, version
    resolution and yanks, the Worker static-assets store, the registry Worker serving `/apps/list`,
    `/apps/r/<id>/<version>` and `/apps/a/<sha256>`, and the countersigning pipeline. Synchronized-work
    and compute-pool are its first releases.
  - Parent: a one-shot `registry-authority-key` workflow generates the authority key in CI and writes
    its seed to `CITADEL_REGISTRY_AUTHORITY_MLDSA_SEED`; the public key is committed and pinned. The
    `app-sign` action and the per-app workflow template (part 3.8). The kernel: manifest format 2,
    install verification in the order of 3.2, `[apps] preinstall`, the floor of countersigned
    releases replacing embedded modules (`first_party_bundles.rs` keeps manifests only), and
    version-below-running accepted under a verified yank. The page: the verified `/apps/list`, the
    client-driven first-party update, loading global releases from `/apps/a/<sha256>`;
    `apps/catalogue/catalogue.json` and the bundled catalogue are removed.
  - Synchronized-work and compute-pool move to their own repos (history kept with `git filter-repo`)
    and publish through the pipeline.
- **Tests**, each refusal with a valid control: a wrong author key; a missing countersignature; a
  tampered manifest; an artefact digest mismatch (also at `/apps/a/<sha256>`, before instantiation);
  an author key not recorded for that app id; a list older than one already seen. A yanked version is
  replaced and an unyanked lower one is refused; an auto-update that grows capabilities stops at
  `NeedsConsent`; the floor provisions a workspace with the registry unreachable. Registry logic is
  tested against an in-memory `RegistryStore`.
- **Rollback**: remove the registry Worker's routes; installs keep the version they hold and new
  workspaces provision from the floor. The kernel keeps reading embedded modules for one release, so
  a rollback of the kernel loses nothing.
- **Users see**: nothing until an app is updated; then the app updates without a site deploy.
- **Decisions**: D3, D4 and D5, decided 2026-11-30.

## Step 2: host ports P1-P8, P10

- **Moves**: the ports of part 2.3 in the host (`lib/citadel-apps/host`, `lib/citadel-apps/runtime`)
  and the kernel (`AppsRequest::Call` gains `documents`, `documents.assets`, `chat.attach`), ts-rs
  types in `citadel-app-sdk-types`. Then the **bundled** Docs is rewired onto them: its transport,
  outbox, cache, pictures, chat and permission code call the ports instead of the stack modules. This
  is the strangler step: when Docs later leaves, the ports it uses are the ones it already uses.
- **Tests**: per port, a fixture app in `apps/sdk-fixtures` and kernel tests: refused without the grant,
  refused when the member lacks the human permission, refused outside the install's scope, allowed
  with all three (control). Outbox: edits made offline survive a reload and are sent on reconnect;
  sign-out lists them with no app mounted. Every existing Docs unit, harness and integration spec
  passes unchanged: they are the behavioural contract.
- **Rollback**: per port, revert; the bundled Docs keeps an adapter to the old modules for one release.
- **Users see**: nothing.

## Step 3: runtime glue loader; Calendar leaves the bundle

- **Moves**: `mountFor('wasm-bindgen-glue-firstparty')` loads the glue release's entry from
  `/apps/a/<sha256>` after verifying the signed manifest, instead of `GLUE_TABS`'s import
  (`lib/citadel-apps/first-party/registry.ts:41-43`). The release brings its own React copy and
  renders in its own root; the host contract is the ports plus CSS custom properties for theme.
  Calendar's UI, glue and Rust move to a `citadel-calendar` repo; `AppLayout`'s background reminders
  and the share target's booking link call the installed app (a host event) instead of importing it.
- **Tests**: a glue release whose digest or signature is wrong is never imported (negative control);
  an unsigned path under `/apps/a/` is refused; Calendar's 80 test files move with it; the parent keeps
  a contract test of the glue host.
- **Rollback**: the bundled Calendar stays behind a kernel-config switch for one release
  (`[apps] bundled_glue = ["net.avarok.calendar"]`, explicit, no default), then is removed.
- **Users see**: nothing; Calendar fixes stop waiting on site deploys.
- **Decision needed first**: D2 (runtime glue).

## Step 4: the kernel becomes app-scoped

- **Moves**: `citadel-doc-codecs` (the `DocCodec` trait, the `cdoc-crdt/2` codec, `opaque/1`);
  `DocumentsRelay` becomes keyed by (app id, address); `Documents`, `ChatDocuments` and
  `DocumentPictures` requests become aliases for `net.avarok.docs`. Storage keys for Docs stay as they
  are (`citadel_workspace.documents.<node>`, `citadel_workspace.chat_documents.<node>.<doc>`); other apps
  get `citadel_workspace.app_docs.<app>.<node>`.
- **Tests**: the 20 relay tests run against both request forms; an app cannot address another app's
  log (negative control: same node, other app id); `opaque/1` relays without binding; the codec crate
  is the only one linking `cdoc-crdt` (a dependency check, with a control that adds the dep elsewhere).
- **Rollback**: the aliases are the old code paths; revert the PR. **Users see**: nothing.

## Step 5: Docs leaves the bundle (runtime glue from citadel-docs)

- **Moves**: `lib/cdoc`, `components/documents`, the vendored glue, binaries, fonts and patterns into
  citadel-docs `app/`, built as a format-2 glue release; the Docs perf gates and harnesses move with
  it. Kernel provisions a workspace-scope `net.avarok.docs` install in every workspace (a migration
  that runs once, idempotent, like Calendar's provisioning). The stack's mount points
  (`WorkspaceView`, file manager, chats, creation dialogs) mount "the app this node opens in" through
  the host instead of importing Docs.
- **Tests**: every Docs integration spec passes against the registry-loaded release, including
  `a-document-opens-after-a-reload-with-no-connection.spec.ts` (the host now caches installed releases
  by digest for offline); a contract-fixture suite reads every persisted record shape of today's Docs
  (server log, snapshot, pictures, device copies, held edits, chat documents) with the moved code.
- **Rollback**: `[apps] bundled_glue` keeps the bundled Docs for one release; at the registry level,
  yank. **Users see**: the first open after the switch downloads Docs (about 9 MB with fonts) unless
  it is cached; afterwards nothing, and Docs fixes arrive without site deploys.

## Step 6: remove the bundled copies

After a release with no rollback: delete the bundled Docs and Calendar, `vendor/`, `public/cdoc`,
`public/fonts/cdoc`, the Docs entries in the bundle budget, `check-ui-mounts-serve-cdoc.mjs`, the
`bundled_glue` switch. The import gate's allowlist reaches zero. The
budget falls by the Docs and Calendar chunks; the PWA precache falls by about 7 MB (the Docs and Calendar binaries and patterns; the fonts were never precached).

## Step 7: ABI minor 2 and Docs on ABI-1

- **Stack**: P9 (`canvas.raster`, `input.text`, rich `clipboard`, `ui` controls), host and fixtures,
  `ABI_MINOR = 2`. **citadel-docs**: the paint and input layers in Rust, the module on the ABI,
  incremental import within the 2 s budget, PDF as a second module of the release.
- **Users see**: nothing; the glue release is replaced by an ABI-1 release through the normal update.
  The first-party glue exception can then be withdrawn for Docs.

## Step 8: Calendar on ABI-1 (optional)

A rewrite of 215 React files onto a canvas with host-rendered controls. Worth it only if the sandbox
matters for Calendar or the glue ABI is to be retired entirely (D14).

## Existing data: nothing moves

| Data | Where | Migration |
|---|---|---|
| Page logs, snapshots, pictures | kernel storage, `citadel_workspace.documents.*` | none: Docs' keys are kept as an alias |
| Chat document logs | `citadel_workspace.chat_documents.*` | none |
| Node app metadata `{app: "docs"}` (v1) | node `metadata` | read as `net.avarok.docs`; v2 written only on a new page |
| Chat document ids `cdoc-<uuid>` | chat messages, keys | kept; other apps get their own prefix |
| Device copies, held edits, at-rest keys | IndexedDB, agent LocalDB (`cdoc-chat:` keys) | the device cache port maps Docs to its current namespaces |
| 1:1 chat documents in flight | P2P `CdocChatSync` | decoded as `AppDocSync` for the window of D7 |

No step deletes a record, and the contract fixtures (the `docs/contracts` pattern) pin each shape.

## Offline and self-hosted builds

- **Offline use**: the host caches each installed release by digest when it is installed or updated,
  and serves it from that cache with no network. Content-addressed URLs cannot mix generations, which
  is the failure the PWA comment in `vite.config.ts` warns about for runtime caching.
- **Self-hosted source build** (`docs/INSTALL.md`, proved by `.github/workflows/self-host-build.yml`):
  the UI image's build fetches the floor's files from the registry by digest (or from an explicit
  mirror directory for builds with no internet), verifies them, and serves them under `/apps/`; the
  kernel image carries the floor manifests. Once built, it runs offline. A self-hoster who wants
  updates sets an explicit upstream for `/apps/` (no default); otherwise they update by rebuilding.
- **Air-gapped**: a mirror is the registry's list plus its files, produced by one script the
  registry repo publishes; signatures make the mirror's origin irrelevant.

# Citadel Apps encapsulation and the App Registry

Status: design, for owner review. Nothing here is built yet unless it says "exists".
Written against `origin/master` at 0ec2fef8 (2026-11-30) and citadel-docs `main` at 5e5a7bb.

## The goal, in the owner's words

> "Ideally, it is, that way, it may be a standalone repo with its own pipeline for deployment to
> the App Registry, that way, we don't have to update the entire stack just for fixes to the docs
> or other Citadel Apps."

So the test of this design is one sentence: **a fix to Docs (or any Citadel App) reaches every
workspace without a release of the parent stack** (no UI deploy, no kernel deploy, no agent
release).

## Where things stand (verified, details in part 1)

- **Docs is not a Citadel App.** It has no manifest and no install record. Its UI is compiled into
  the page bundle (`citadel-workspaces/src/lib/cdoc`, 265 files; `src/components/documents`, 127
  files). Its two wasm binaries are committed under `citadel-workspaces/public/cdoc` and its glue
  under `citadel-workspaces/vendor/cdoc`. The kernel links `cdoc-crdt` (root `Cargo.toml:54`) and
  decodes, binds and compacts every document update with it.
- **67 stack files outside Docs reach into it** (37 production, 30 tests), and Docs' production code reaches
  back into 42 stack modules. Several "Docs" types are in fact shared stack types that live in the
  wrong place (`Clock`, `ChatPeer`, `LocalDbPort`, `LinkState`).
- **Calendar is a manifest-carrying app on the glue ABI** (`wasm-bindgen-glue-firstparty`): React
  in the page bundle (215 files), glue in `citadel-workspaces/vendor/calendar`, its signed
  manifest embedded in the kernel at deploy. Its edges to the stack already go through ports.
- **compute-pool and synchronized-work are real `citadel-app-abi-1` apps**, but they too ship
  inside the stack: their modules are signed at deploy and compiled into the kernel binary
  (`citadel-workspace-server-kernel/src/kernel/apps/first_party_bundles.rs`).
- **Much of a registry already exists in the kernel**: signed manifests, install, update,
  rollback, consent, artifact fetch and upload (`AppsRequest`,
  `citadel-workspace-types/src/apps_protocol.rs`). What is missing is the part outside it: there
  is no pipeline that publishes an app, `apps/catalogue/catalogue.json` has `entries: []`, and
  the catalogue is built into the UI bundle, so even a listed app could only change with a deploy.
- **The ABI declares a `documents` capability but nothing implements it.** The host's
  `DocumentsPort` has no implementation and the kernel answers every documents call
  `Unavailable` (`citadel-workspace-server-kernel/src/kernel/command_processor/apps_call.rs:125`).

## The recommendation in one screen

1. **Docs moves into the citadel-docs repo** (engine and app together, one pipeline), id
   `net.avarok.docs`. End state: a `citadel-app-abi-1` module on a host-owned canvas.
2. **The host grows ten versioned ports** so that Docs needs nothing else from the stack:
   documents (log relay, v2), document assets, device cache with a host-owned outbox, file
   handoff and export, presence (in documents), chat attach, permission query, peer documents,
   ABI minor 2 (raster canvas, text input/IME, rich clipboard, host controls), and the events
   the stack raises today by importing Docs. Part 2 has the types.
3. **The kernel's relay becomes app-scoped and format-pluggable.** The server genuinely has to
   understand CRDT bytes (authorship binding, refusal of damaged bytes, its own compaction), and a
   Durable Object cannot run app-supplied wasm, so the CRDT stays in the kernel behind a
   `DocCodec` trait keyed by a declared format (`cdoc-crdt/2`, plus `opaque/1` for apps without a
   server codec). An editor fix never touches the codec; only a CRDT format change does.
4. **An App Registry outside the stack's release**: a registry Worker serves `GET /apps/list` (the
   signed list of apps, versions and yanks) and every artefact content-addressed under the same-origin
   `/apps/` path, all I/O behind a `RegistryStore` interface. Each app repo has a tag-triggered
   workflow that builds and signs as the app's author; the Registry Authority countersigns.
   First-party installs update themselves when a newer compatible version needs no new consent;
   `Rollback` and a signed "yank" undo a bad one.
5. **A transitional runtime-glue stage**: Calendar first, then Docs, leave the page bundle as
   signed first-party glue releases loaded at runtime from the registry, before (optionally)
   becoming ABI-1 modules. This delivers the owner's goal months before an ABI-1 Docs could.

## Parts

| Part | File | What it holds |
|---|---|---|
| 1 | `citadel-apps-encapsulation-1-dependency-map.md` | every edge between Docs/Calendar and the stack, with file:line evidence |
| 2 | `citadel-apps-encapsulation-2-target.md` | repo choice, host ports and their types, the document-agnostic kernel, canvas fit |
| 3 | `citadel-apps-encapsulation-3-registry.md` | manifest, versions, ABI rules, signing, catalogue, hosting, install/update/rollback, pipeline |
| 4 | `citadel-apps-encapsulation-4-migration.md` | the steps, each shippable on its own, with tests, rollback, data and what users see |
| 5 | `citadel-apps-encapsulation-5-decisions.md` | risks, and the owner decisions with a recommendation each |

## Relation to earlier designs

`citadel-apps-and-coupons-design.md` (R1) and `citadel-apps-and-coupons-design-r2.md` (R2) built
the app platform this design stands on. Two of their decisions change here; the owner decided the
first on 2026-11-30 (D5) and is asked to confirm the second (D2):

- R1 §2.7 and the 2026-10-21 decision put the global catalogue in this repo, "signed at deploy"
  and served as a static asset of the UI. A catalogue that changes only when the stack deploys
  cannot deliver an app fix without a stack release, so it becomes `GET /apps/list`, served and
  countersigned by the registry (part 3.4).
- R1 §2.10 kept Docs on the glue ABI as an Active workspace install "so existing documents keep
  opening". That stays, but as a stage with an exit, and the glue is loaded from the registry
  rather than the bundle.

Nothing in R2's network model (`net.*`, `ihttp.*`), storage backends or permission model changes.

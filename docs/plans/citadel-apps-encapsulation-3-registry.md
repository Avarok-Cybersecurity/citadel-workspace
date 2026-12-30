# Part 3: the App Registry and the per-app pipeline

What exists is reused: the manifest (`citadel-workspace-types/src/apps_manifest.rs`), the
signature (`citadel-app-signature`, domain `citadel-app-v1\0`, ML-DSA-65), the signer tool
(`apps/first-party/signer`), kernel install, update, rollback and consent
(`citadel-workspace-types/src/apps_protocol.rs`), the client's verify-before-instantiate
(`lib/citadel-apps/runtime/release-loader.ts`, `lib/citadel-apps/host/verify-artifact.ts`) and the
catalogue format 1 (`lib/citadel-apps/manifest/catalogue-format.ts`, replaced by the list of
3.4). What is new is everything that lets a release reach a workspace without the stack: a pipeline,
a countersigning Registry Authority, a list served by the registry rather than the UI bundle,
artifact hosting, and update discovery.

## 3.1 Manifest and versioning

- **Version**: semver, strictly increasing per id (exists). A release is immutable: the same
  (id, version) never names different bytes.
- **Manifest format 2** (the manifest is `deny_unknown_fields`, so new fields need a new format
  that kernels learn before any app uses it):
  - `resources: [{ path, sha256, bytes, kind: module | asset | glue }]`: a release of several files
    (Docs: editor and PDF modules, fonts, hyphenation patterns; a glue release: its JS and wasm).
    Each is at most 8 MiB, the release at most a new `MAX_RELEASE_BYTES` (proposed 64 MiB). Both
    signatures cover `sha256(manifest bytes)`, so they cover every listed file transitively (3.2);
    `artifact` stays as the entry module for ABI-1.
  - `documents: { format: "cdoc-crdt/2" }` for an app that uses P1 (part 2.4).
  - `sdk.abi_minor: u32`: the lowest ABI minor the release needs (2.5).
- The publisher writes format 1 whenever it needs nothing from format 2, so older kernels can still
  install it (3.3).
- **Optional fields and surfaces added within a format**: `opens` (the files an app opens), `creates`
  (the products it creates, `citadel-workspace-types/src/apps_creates.rs`) and the `desktop_window`
  surface. A manifest without them reads as it always did. A kernel or page from before one of them
  refuses a manifest that has it, whole, as it refuses any unknown field, and never runs the app with
  the field ignored: a kernel does not publish, install or update to that release (an install it
  holds stays on its version), and a page left open from before shows the app as unavailable until
  it is reloaded. So a publisher adds one in a new release of its app, once
  the workspaces it is for have the release that reads it; a listing already published is not
  changed.
  - `creates`: 1 to 8 of `{ name, extension, file_name, surface }`. `name` is what "Create File"
    calls it; `file_name` is what a new one is suggested, without its extension. `extension` must be
    one the app `opens`, so what it creates can always be opened again, and `surface` one of its own.

## 3.2 Two signatures: the author's and the Registry Authority's (D3)

- **Hash**: SHA-256 for every artefact. It is already the digest the manifest, the existing
  signature message and the `/apps/a/<sha256>` addresses use; browsers compute it natively
  (`crypto.subtle.digest`) and it is FIPS 180-4, beside FIPS 204's ML-DSA. BLAKE3 is faster, but an
  artefact is at most 8 MiB (milliseconds either way) and it would add a second hash implementation to
  every verifier and change every digest already published.
- **Author signature**: the existing one (`citadel-app-signature`, domain `citadel-app-v1\0`) over the
  id, version, `sha256(manifest)` and `sha256(entry module)`, made with the author's ML-DSA-65 key.
  The manifest lists every artefact's digest (3.1), so it covers them all. A first-party app's author
  key is the existing first-party key (`34b0 a177 4fb3 cb9b`, seed `CITADEL_APP_SIGNING_SEED_HEX`).
- **Countersignature**: the Registry Authority signs the author-signed manifest, under its own key
  and domain `citadel-registry-authority-v1\0`, over the id, version, `sha256(manifest)`,
  `sha256(author signature)` and `sha256(author public key)`. Binding the author key means a valid
  author signature cannot be paired with another author's countersignature.
- **The list** (3.4) is countersigned too (domain `citadel-registry-list-v1\0`, over its exact bytes),
  and records for each app id the one author key the authority accepts for it.
- **Install verifies, in this order**, and any failure refuses the install:
  1. the authority's countersignature (on the list, then on the release), against the pinned
     registry-authority public key;
  2. the author's signature, against the author key the verified list records for that app id (a
     manifest's own `publisher.mldsa65_public_key` must equal it);
  3. each downloaded artefact's SHA-256 against the manifest.
  The kernel does this before it stores an install, and the page and the agent again before they
  instantiate, all in Rust (`citadel-app-signature`); a key change still puts an install in
  `NeedsConsent`.
- **Keys**: the registry-authority key is generated in CI only, by a one-shot workflow that writes
  its seed straight to the org secret `CITADEL_REGISTRY_AUTHORITY_MLDSA_SEED` (selected repositories:
  the registry's) and publishes only the public key, which is committed and pinned in the kernel and
  clients. No agent, log or chat sees a seed. Signing jobs run in a GitHub environment, `app-release`,
  that admits tags on the default branch only, and pass seeds to the signer through its environment.
- **Reusable action**, `app-sign`, in the parent repo's `.github/actions`, pinned by tag from every
  app repo: signs as the author, then verifies with the public key it expects before uploading (the
  pattern `release-sign-tool` follows for the agent).

## 3.3 ABI compatibility rules

1. A host runs a release whose `sdk.abi` it speaks and whose `sdk.abi_minor` is at most its own
   (`ABI_MINOR` in `citadel-app-sdk-types` `abi.rs`, 1 today). A release asking for more is shown
   "needs a newer workspace", never instantiated.
2. Minors are additive: a new group, op, event or draw command. Nothing is removed or changes meaning
   within a major. An app must cope with `Refused::Unavailable` for anything newer than its minimum.
3. A new major is a new import namespace (`citadel_app_abi_2`); a host supports the current and the
   previous major for at least two stack releases.
4. A kernel installs a manifest only in a format it reads and only with a `documents.format` it has
   a codec for. The list keeps more than one version of an app, so a lagging self-hosted stack
   picks the highest version it can run.
5. The glue ABI (`wasm-bindgen-glue-firstparty`) is first-party only, as now, and versioned the same
   way against the host's glue contract (the ports a `GlueInstance` offers).

## 3.4 The list: `GET /apps/list` (D5)

- There is no catalogue file. The registry assembles the list through its store (3.5) and serves
  `GET /apps/list`: every app id with its recorded author key, its versions (each with its manifest's
  digest) and its yanks (`{ version, reason }`), plus `list_version`, strictly increasing. This
  supersedes the 2026-10-21 decision (catalogue in this repo, signed at deploy, served with the UI).
- The response carries the list's exact bytes and the authority's countersignature over them. Clients
  verify it as they verify a release (3.2), keep the highest `list_version` they have seen and refuse a
  lower one, so a stale or replayed list cannot roll an install back.
- A release is fetched as `GET /apps/r/<id>/<version>`: the manifest, the author signature and the
  countersignature; its files at `/apps/a/<sha256>`.
- Policy checks (today's `scripts/check-app-catalogue.mjs`) run in the registry's pipeline before the
  authority countersigns. `apps/catalogue/catalogue.json` and the UI's bundled copy
  (`src/build/app-catalogue-asset.ts`) are removed; the kernel's floor (3.7) covers an unreachable
  registry.

## 3.5 Where artefacts are hosted (D4)

**A registry Worker with static assets** on the routes `work.avarok.net/apps/*` and
`*.work.avarok.net/apps/*`. A more specific route takes precedence over the tenant Worker's
`work.avarok.net/*` (`deploy/tenant-worker/wrangler.toml:29-32`), so the page reads it same-origin:
no CSP change (`connect-src 'self'`), no new storage service, and the deploy token the stack already
uses.

- **All I/O behind `RegistryStore`** (SBIO): read a release record, read an artefact by digest, list
  the stored releases and yanks. Verification, list assembly, version resolution and yanks are pure
  functions of what the store returns. The one implementation is the Worker's static-assets store;
  tests use an in-memory store behind the same interface. A filesystem store (a local full-stack
  serve) is a later implementation of the same interface and is not built now.
- Layout: `/apps/list`, `/apps/r/<id>/<version>`, and `/apps/a/<sha256>` for every file of every
  listed version, served immutable (`cache-control: public, max-age=31536000, immutable`). The path
  is the digest, and the Worker refuses to serve bytes whose digest differs.
- The registry pipeline assembles the assets from each app's GitHub release (by digest), so the
  registry repo holds no binaries. Static assets allow 25 MiB per file, above the 8 MiB cap.
- A manifest's `locations` list the registry URL first and a `github_pinned` location second
  (an `artifacts` branch commit in the app repo): the kernel's fetcher already resolves that to
  `raw.githubusercontent.com` (`kernel/apps/fetcher.rs:49-51`) and follows only same-host redirects
  (`fetcher.rs:68-70`), which rules out GitHub release download URLs as a location.

## 3.6 Discover, install, update, roll back

- **Discover**: the marketplace reads the verified `/apps/list` (replacing `/apps/catalogue.json`) and
  the kernel's workspace listings (exists).
- **Install**: `AppsRequest::Install` with `ListingOffer::Signed`, which gains the countersignature
  and the verified list entry; the kernel verifies in the order of 3.2. For a global listing the
  kernel stores the manifest and signature only; the page loads files from `/apps/a/<sha256>`, and
  the kernel's `FetchArtifact` remains for workspace-registry and uploaded apps. First-party bytes
  then no longer count against a tenant's `storage_gb` (D16).
- **Update**: the page compares installs with the list when it loads it. For a first-party
  install whose newer compatible version asks for nothing it was not granted, any member's page sends
  `AppsRequest::Update` with the signed offer; the kernel verifies it as it does now and every
  member's page is told of the release change (exists). Anything that grows capabilities or changes
  key stays `NeedsConsent` (exists). Auto-update policy is D11.
- **Roll back**: `AppsRequest::Rollback` by `AppManage` (exists), and registry-wide by yanking: a page
  that finds its install's version yanked in a verified list sends `Update` to the highest
  non-yanked compatible version, which the kernel accepts below the running one only with that signed
  list attached. This needs one kernel change (accept a lower version under a verified yank).
- **Uninstall**: exists; documents are workspace content, never app storage, so `purge_storage` never
  touches a document log (D12 asks whether Docs may be uninstalled at all).

## 3.7 First-party apps pre-installed

- The kernel's configuration names them explicitly, `[apps] preinstall = ["net.avarok.docs",
  "net.avarok.calendar"]` (no default, per PCND; the hosted tenant and `kernel.toml` both set it).
- The kernel carries a **floor**: the countersigned releases (manifests and signatures, not the modules) of each preinstalled app at
  the version current when the stack was built, generated at deploy from the verified list. Provisioning
  installs the floor version at workspace scope (as Calendar is provisioned now, `first_party.rs`);
  the first page that loads the list moves it forward. The floor is what makes offline and
  self-hosted provisioning work; a stack release only refreshes it and is never needed for a fix.

## 3.8 The per-app workflow (template)

One workflow in each app repo, triggered by a `v*` tag on the default branch:

1. **verify**: the tag equals the manifest's `version`; the version is above the list's highest.
2. **build**: reproducibly, with the toolchain pinned by the repo's `rust-toolchain.toml` (the rules of
   `scripts/build-first-party-apps.mjs`: `--locked`, remapped paths, own target dir), then the
   manifest's digests are written.
3. **test**: the app's own suite, its perf gates (Docs' paint and scroll checks move here), and the
   ABI fixtures from `citadel-app-sdk-types` at the minor it declares.
4. **contract**: the app runs in the parent's host harness at the parent's current master, headless,
   against a fake kernel (no Docker, no shared backend); D13 asks whether the parent's Docs specs
   also gate an app release.
5. **sign** as the author (environment `app-release`) with `app-sign`, then **publish**: a GitHub
   release with the files and the author signature, the `artifacts` branch commit, and a pull request
   to `citadel-app-registry` naming the release.
6. The registry's own workflow checks the release, verifies the author signature against the key it
   records for the id, countersigns the release and the list as the Registry Authority, and deploys
   the registry Worker. That deploy is the only step that touches Cloudflare.

## 3.9 How a Docs fix ships, end to end

Fix merged in citadel-docs, tag `v1.4.1` pushed; the app workflow builds, tests, signs and opens the
registry pull request; it merges on green; the registry Worker deploys. Within one list fetch,
every page with a Docs install at 1.4.0 that reads `/apps/list` sends `Update`, the kernel verifies and records 1.4.1, and
open documents reload into the new release at the next mount. No parent pull request, no UI deploy,
no kernel deploy, no agent release. If 1.4.1 is bad: yank it in the registry, and installs return to
1.4.0 on their next list read; a workspace admin can also `Rollback` at once.

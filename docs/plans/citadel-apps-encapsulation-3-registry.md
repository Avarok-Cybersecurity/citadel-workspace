# Part 3: the App Registry and the per-app pipeline

What exists is reused: the manifest (`citadel-workspace-types/src/apps_manifest.rs`), the
signature (`citadel-app-signature`, domain `citadel-app-v1\0`, ML-DSA-65), the signer tool
(`apps/first-party/signer`), kernel install, update, rollback and consent
(`citadel-workspace-types/src/apps_protocol.rs`), the client's verify-before-instantiate
(`lib/citadel-apps/runtime/release-loader.ts`, `lib/citadel-apps/host/verify-artifact.ts`) and the
catalogue format 1 (`lib/citadel-apps/manifest/catalogue-format.ts`). What is new is everything that
lets a release reach a workspace without the stack: a pipeline, a catalogue that is not in the UI
bundle, artifact hosting, and update discovery.

## 3.1 Manifest and versioning

- **Version**: semver, strictly increasing per id (exists). A release is immutable: the same
  (id, version) never names different bytes.
- **Manifest format 2** (the manifest is `deny_unknown_fields`, so new fields need a new format
  that kernels learn before any app uses it):
  - `resources: [{ path, sha256, bytes, kind: module | asset | glue }]`: a release of several files
    (Docs: editor and PDF modules, fonts, hyphenation patterns; a glue release: its JS and wasm).
    Each is at most 8 MiB, the release at most a new `MAX_RELEASE_BYTES` (proposed 64 MiB). The
    signature already covers `sha256(manifest bytes)`, so it covers every listed file transitively;
    `artifact` stays as the entry module for ABI-1.
  - `documents: { format: "cdoc-crdt/2" }` for an app that uses P1 (part 2.4).
  - `sdk.abi_minor: u32`: the lowest ABI minor the release needs (2.5).
- The publisher writes format 1 whenever it needs nothing from format 2, so older kernels can still
  install it (3.3).

## 3.2 Signing in CI, verification at install

- **Where the key lives**: as an org secret limited to the app repos (`CITADEL_APP_SIGNING_SEED_HEX`
  is already an org secret with selected-repository visibility), read only by the release job, which
  runs in a GitHub environment, `app-release`, that admits tags on the default branch only. The seed
  is passed to the signer through its environment and never echoed. Which key that is, the kernel's
  first-party key (fingerprint `34b0 a177 4fb3 cb9b`) or the separate tab-publisher key pair
  (fingerprint `d6b0 eae8 7f7c 0a28`, not trusted by any kernel today), is decision D3.
- **Reusable action**, `app-sign`, in the parent repo's `.github/actions` and pinned by tag from
  every app repo: builds nothing, signs `manifest.json` plus each resource's digest with the signer,
  then verifies the signature with the public key it expects before it uploads anything (the
  pattern `release-sign-tool` follows for the agent).
- **Verification**, all of which exists and stays: the kernel verifies the signature and pins the
  publisher key in the install record (`kernel/apps/install.rs`, `verify_listing_with`); the page
  re-hashes every file and re-verifies the signature in the wasm client before it instantiates or
  imports anything; a key change puts the install in `NeedsConsent`.

## 3.3 ABI compatibility rules

1. A host runs a release whose `sdk.abi` it speaks and whose `sdk.abi_minor` is at most its own
   (`ABI_MINOR` in `citadel-app-sdk-types` `abi.rs`, 1 today). A release asking for more is shown
   "needs a newer workspace", never instantiated.
2. Minors are additive: a new group, op, event or draw command. Nothing is removed or changes meaning
   within a major. An app must cope with `Refused::Unavailable` for anything newer than its minimum.
3. A new major is a new import namespace (`citadel_app_abi_2`); a host supports the current and the
   previous major for at least two stack releases.
4. A kernel installs a manifest only in a format it reads and only with a `documents.format` it has
   a codec for. The catalogue keeps more than one version of an app, so a lagging self-hosted stack
   picks the highest version it can run.
5. The glue ABI (`wasm-bindgen-glue-firstparty`) is first-party only, as now, and versioned the same
   way against the host's glue contract (the ports a `GlueInstance` offers).

## 3.4 The catalogue

- **Source of truth**: a new repo, `citadel-app-registry`, holding `catalogue.json` and the policy
  checks (today's `scripts/check-app-catalogue.mjs` moves there). Changes arrive as pull requests
  opened by app pipelines; a first-party entry whose checks pass merges automatically.
- **Format 2** (format 1 keeps being read): one entry per (id, version), so several versions of an app
  can be listed, plus `yanked: [{ id, version, reason }]`, `catalogue_version` strictly increasing,
  and a detached catalogue signature under a registry key (domain `citadel-app-catalogue-v1\0`, as R1
  §2.7 planned). Clients keep the highest `catalogue_version` they have seen and refuse a lower one,
  so a stale or replayed catalogue cannot roll an install back.
- **Served** at `/apps/catalogue.json`, which is already `GLOBAL_CATALOGUE_URL`
  (`lib/citadel-apps/listing-model.ts:13`), by the registry Worker (3.5). The copy the UI bundle
  emits today (`citadel-workspaces/src/build/app-catalogue-asset.ts`) stays as the offline floor.

## 3.5 Where artefacts are hosted

**Recommendation: a registry Worker with static assets**, deployed by the registry repo's
pipeline, on the routes `work.avarok.net/apps/*` and `*.work.avarok.net/apps/*`. A more specific
route takes precedence over the tenant Worker's `work.avarok.net/*`
(`deploy/tenant-worker/wrangler.toml:29-32`), so the page reads it same-origin: no CSP change
(`connect-src 'self'`), no new storage service, and the deploy token the stack already uses.

- Layout: `/apps/catalogue.json`, its signature, and `/apps/a/<sha256>` for every file of every
  listed version, served immutable (`cache-control: public, max-age=31536000, immutable`). The
  path is the digest, and the Worker refuses to serve bytes whose digest differs.
- The registry pipeline assembles the assets from each app's GitHub release (by digest), so the
  registry repo holds no binaries. Static assets allow 25 MiB per file, above the 8 MiB cap.
- A manifest's `locations` list the registry URL first and a `github_pinned` location second
  (an `artifacts` branch commit in the app repo): the kernel's fetcher already resolves that to
  `raw.githubusercontent.com` (`kernel/apps/fetcher.rs:49-51`) and follows only same-host redirects
  (`fetcher.rs:68-70`), which rules out GitHub release download URLs as a location.
- R2 is the alternative (D4): unlimited history and no redeploy per release, at the cost of a new
  binding and a bucket.

## 3.6 Discover, install, update, roll back

- **Discover**: the marketplace reads `/apps/catalogue.json` (exists) and the kernel's workspace
  listings (exists).
- **Install**: `AppsRequest::Install` with `ListingOffer::Signed` (exists). For a global listing the
  kernel stores the manifest and signature only; the page loads files from `/apps/a/<sha256>`, and
  the kernel's `FetchArtifact` remains for workspace-registry and uploaded apps. First-party bytes
  then no longer count against a tenant's `storage_gb` (D16).
- **Update**: the page compares installs with the catalogue when it loads it. For a first-party
  install whose newer compatible version asks for nothing it was not granted, any member's page sends
  `AppsRequest::Update` with the signed offer; the kernel verifies it as it does now and every
  member's page is told of the release change (exists). Anything that grows capabilities or changes
  key stays `NeedsConsent` (exists). Auto-update policy is D11.
- **Roll back**: `AppsRequest::Rollback` by `AppManage` (exists), and registry-wide by yanking: a page
  that finds its install's version yanked in a verified catalogue sends `Update` to the highest
  non-yanked compatible version, which the kernel accepts below the running one only with that signed
  catalogue attached. This needs one kernel change (accept a lower version under a verified yank).
- **Uninstall**: exists; documents are workspace content, never app storage, so `purge_storage` never
  touches a document log (D12 asks whether Docs may be uninstalled at all).

## 3.7 First-party apps pre-installed

- The kernel's configuration names them explicitly, `[apps] preinstall = ["net.avarok.docs",
  "net.avarok.calendar"]` (no default, per PCND; the hosted tenant and `kernel.toml` both set it).
- The kernel carries a **floor**: the signed manifests (not the modules) of each preinstalled app at
  the version current when the stack was built, generated at deploy from the catalogue. Provisioning
  installs the floor version at workspace scope (as Calendar is provisioned now, `first_party.rs`);
  the first page that loads the catalogue moves it forward. The floor is what makes offline and
  self-hosted provisioning work; a stack release only refreshes it and is never needed for a fix.

## 3.8 The per-app workflow (template)

One workflow in each app repo, triggered by a `v*` tag on the default branch:

1. **verify**: the tag equals the manifest's `version`; the version is above the catalogue's highest.
2. **build**: reproducibly, with the toolchain pinned by the repo's `rust-toolchain.toml` (the rules of
   `scripts/build-first-party-apps.mjs`: `--locked`, remapped paths, own target dir), then the
   manifest's digests are written.
3. **test**: the app's own suite, its perf gates (Docs' paint and scroll checks move here), and the
   ABI fixtures from `citadel-app-sdk-types` at the minor it declares.
4. **contract**: the app runs in the parent's host harness at the parent's current master, headless,
   against a fake kernel (no Docker, no shared backend); D13 asks whether the parent's Docs specs
   also gate an app release.
5. **sign** (environment `app-release`) with `app-sign`, then **publish**: a GitHub release with the
   files, the `artifacts` branch commit, and a pull request to `citadel-app-registry` adding the entry.
6. The registry repo's own workflow checks the entry, signs the catalogue, and deploys the registry
   Worker. That deploy is the only step that touches Cloudflare.

## 3.9 How a Docs fix ships, end to end

Fix merged in citadel-docs, tag `v1.4.1` pushed; the app workflow builds, tests, signs and opens the
registry pull request; it merges on green; the registry Worker deploys. Within one catalogue fetch,
every page with a Docs install at 1.4.0 sends `Update`, the kernel verifies and records 1.4.1, and
open documents reload into the new release at the next mount. No parent pull request, no UI deploy,
no kernel deploy, no agent release. If 1.4.1 is bad: yank it in the registry, and installs return to
1.4.0 on their next catalogue read; a workspace admin can also `Rollback` at once.

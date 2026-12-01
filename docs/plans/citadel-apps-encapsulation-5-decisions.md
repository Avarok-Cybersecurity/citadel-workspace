# Part 5: risks and owner decisions

## Risks

| Risk | Where it bites | Mitigation |
|---|---|---|
| Runtime glue is first-party JavaScript running in the page's origin; a leaked signing seed is then script injection into every workspace page | steps 3 and 5 | first-party key only, as the glue ABI already requires; the seed is read only in a tag-gated environment; the glue stage ends at step 7 for Docs; D2, D15 |
| Offline regressions: Docs leaves the PWA precache | step 5 | host cache of installed releases by digest; the offline-reload integration spec is a release gate of step 5 |
| Version skew: an app newer than a lagging stack, or a stack newer than an app | every release | ABI minors additive, `abi_minor` and manifest format checked before install, several versions listed, floor manifests (part 3.3, 3.7) |
| A CRDT format change still needs a kernel release | step 4 onwards | accepted by design (D6); `doc_version` exists to make such changes rare and explicit |
| Perf gates leave the parent and stop protecting the product | step 5 | they run in citadel-docs' pipeline on every release; the parent keeps a contract check only (D13) |
| Integration specs for Docs test a moving target | step 5 onwards | the parent pins the Docs version its suite runs against (the floor); a nightly runs the latest catalogue |
| The registry lists a bad first-party release | step 1 onwards | release checks (schema, both signatures, import set, sizes) before the authority countersigns, plus yank and `Rollback`; third-party releases are never countersigned automatically |
| Artefact history in Worker static assets is bounded by redeploys | step 1 onwards | the registry keeps every version any catalogue lists; `github_pinned` keeps every version forever; R2, if this proves tight, is one more `RegistryStore` (D4) |
| Large documents break the ABI-1 budgets (256 MiB, 2 s) | step 7 | incremental import across frames; a second module for PDF; measured by the moved perf gates before the switch |
| A shared type reached through Docs during the move | step 0 | moved to stack modules with every importer updated, no re-exports; the import gate stops new imports into Docs |
| The permission drift (`EditContent` in the UI, `EditMdx` on the server) hides behind the move | now | fixed in step 0 with a failing-first test |
| Several agents share one backend and one worktree | all code steps | no Docker or integration runs from agents; one mega-PR per repo; explicit-path staging |

## Owner decisions

Each is a question with a recommendation, or the owner's answer where one has been given. D1, D3, D4 and
D5 are decided (2026-11-30), so nothing blocks steps 0 and 1.

**D1. Where does Docs live, and may the moved UI code be relicensed?** *Decided 2026-11-30.*
Docs lives in citadel-docs (engine and app in one repo, one release). The UI code that moves there from
this repo, AGPL-3.0-or-later here, is relicensed MIT OR Apache-2.0. The alternative, a new AGPL repo
`citadel-docs-app`, was not taken. *Unblocks step 5.*

**D2. May first-party apps run as signed glue loaded at runtime from the registry, as a stage?**
Recommend yes, first-party only, ending for Docs when it reaches ABI-1. Without it, Docs stays in the
bundle until ABI-1 parity, which is months. *Blocks step 3.*

**D3. Which key signs registry releases?** *Decided 2026-11-30: two signatures.* In the owner's words:
"We need the author to sign the package manifest (which should include a 'hash' field of the WASM that
it will download for verification), then, we, the 'Registry Authority', sign the signed manifest. One
verifies the author, the other verifies that the package came from us."
- The manifest carries a SHA-256 digest for every artefact (module, glue, assets); part 3.1 says why
  SHA-256 and not BLAKE3.
- The author signs the manifest (ML-DSA-65). A first-party app's author key is the existing first-party
  key (`34b0 a177 4fb3 cb9b`). The Registry Authority countersigns the author-signed manifest under a
  new registry-authority key.
- Install verifies, in order: the authority's countersignature; the author's signature, against the
  author key the authority has recorded for that app id; each downloaded artefact's digest. Any failure
  refuses the install (part 3.2).
- The registry-authority key is generated in CI only. Its seed is an org secret,
  `CITADEL_REGISTRY_AUTHORITY_MLDSA_SEED` (selected repos only); the public key is committed and pinned
  in the kernel. No agent, log or chat sees the seed. The tab-publisher key pair (`d6b0 eae8 7f7c 0a28`)
  has no role here.

**D4. Where are artefacts hosted?** *Decided 2026-11-30: a registry Worker with static assets on
`/apps/*`, behind an abstraction.* In the owner's words: "Managing the repository of registry artifacts
should be an abstraction interface, that way, we can easily pivot in the future, keeping the same
business logic, but only changing the I/O if we ever need to change hosts (e.g., on a localhost
fullstack serve, it could come from the local filesystem; don't implement this yet!)." A `RegistryStore`
interface holds all I/O; verification, list assembly, version resolution and yanks stay pure. Only the
Worker static-assets store is built; tests use an in-memory store behind the same interface; no
filesystem store yet (part 3.5).

**D5. Where does the catalogue live?** *Decided 2026-11-30: it is part of the Registry abstraction,
served as an endpoint.* In the owner's words: "It should exist as an endpoint /list or something." No
catalogue file stays in this repo. The registry serves `GET /apps/list`: the signed list of apps, their
versions and yanks, assembled through the store interface and countersigned by the authority; clients
verify it as they verify manifests (part 3.4). **This supersedes the 2026-10-21 decision** (R2's owner
decisions) that put the global catalogue in this repo, signed at deploy and served with the UI.

**D6. The CRDT codec stays compiled into the kernel, so a CRDT format change needs a kernel release.
Accept?** Recommend yes; a Durable Object cannot run app-supplied wasm, and the server's checks
(authorship, damaged bytes, its own compaction) are security and liveness properties. *Blocks step 4.*

**D7. How long are old clients and old peers supported?** (`Documents` requests from a page that predates
the switch; `CdocChatSync` from a peer's older page.) Recommend two stack releases for both, then the
aliases stay on the server and the P2P decoder is removed.

**D8. Docs' ribbon on ABI-1: host-rendered controls, or drawn by Docs with accessible regions?**
Recommend host-rendered controls (consistent, unspoofable, accessible by construction). *Blocks step 7.*

**D9. When may third-party apps use the documents port?** Recommend: with `opaque/1` once step 4 has
shipped; `cdoc-crdt/2` stays first-party.

**D10. How much may an app keep on a device?** Recommend 512 MiB per app per account for the device
cache, below the browser's quota, shown and clearable in Settings.

**D11. Do first-party installs update themselves?** Recommend yes when the new version asks for nothing
the install was not granted; an `AppManage` holder can pin a version or roll back.

**D12. May an admin uninstall Docs?** Recommend no for the workspace-scope Docs install (documents would
become unopenable while their data stays); a member may still hide it for themselves. Calendar stays
uninstallable, as today.

**D13. Does an app release run the parent's Docs integration specs?** Recommend no as a release gate
(minutes become hours and the specs share one backend); the app's own suite plus the parent's host
contract gate a release, and a nightly runs the parent's suite against the latest catalogue.

**D14. Is Calendar rewritten for ABI-1?** Recommend not now: runtime glue (step 3) already delivers
independent releases; revisit if the glue ABI is to be retired.

**D15. Does a first-party release need a human approval?** Recommend no reviewer (fixes should flow), but a
protected default branch, tag-only releases and the `app-release` environment limited to tags.

**D16. Do first-party artefacts count against a tenant's storage?** Recommend they are not stored per
tenant at all (pages load them from `/apps/a/`), so the question disappears for global apps.

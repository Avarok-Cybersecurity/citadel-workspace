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
| The catalogue auto-merges a bad first-party entry | step 1 onwards | entry checks (schema, signature, import set, sizes), plus yank and `Rollback`; third-party entries never auto-merge |
| Artefact history in Worker static assets is bounded by redeploys | step 1 onwards | the registry keeps every version any catalogue lists; `github_pinned` keeps every version forever; R2 if this proves tight (D4) |
| Large documents break the ABI-1 budgets (256 MiB, 2 s) | step 7 | incremental import across frames; a second module for PDF; measured by the moved perf gates before the switch |
| A shared type reached through Docs during the move | step 0 | moved to stack modules with every importer updated, no re-exports; the import gate stops new imports into Docs |
| The permission drift (`EditContent` in the UI, `EditMdx` on the server) hides behind the move | now | fixed in step 0 with a failing-first test |
| Several agents share one backend and one worktree | all code steps | no Docker or integration runs from agents; one mega-PR per repo; explicit-path staging |

## Owner decisions

Each is a question with a recommendation, or the owner's answer where one has been given. **Blocking for step 1: D3, D4 and D5. Step 0 needs none of
them and can start at once.**

**D1. Where does Docs live, and may the moved UI code be relicensed?** *Decided 2026-11-30.*
Docs lives in citadel-docs (engine and app in one repo, one release). The UI code that moves there from
this repo, AGPL-3.0-or-later here, is relicensed MIT OR Apache-2.0. The alternative, a new AGPL repo
`citadel-docs-app`, was not taken. *Unblocks step 5.*

**D2. May first-party apps run as signed glue loaded at runtime from the registry, as a stage?**
Recommend yes, first-party only, ending for Docs when it reaches ABI-1. Without it, Docs stays in the
bundle until ABI-1 parity, which is months. *Blocks step 3.*

**D3. Which key signs registry releases?**
Recommend the existing first-party key (fingerprint `34b0 a177 4fb3 cb9b`): every kernel already trusts
it and its seed is already an org secret with selected-repo visibility. The tab-publisher key pair
(`d6b0 eae8 7f7c 0a28`) is trusted by no kernel; if it is meant to be the registry publisher, step 1 adds it
to `FIRST_PARTY_PUBLISHER_KEYS` and its seed becomes a new org secret, `CITADEL_APP_PUBLISHER_MLDSA_SEED`.
*Blocks step 1.*

**D4. Where are artefacts hosted?**
Recommend a registry Worker with static assets on the `/apps/*` routes, same-origin, nothing new to run.
Alternative: an R2 bucket behind that Worker. *Blocks step 1.*

**D5. The 2026-10-21 decision put the global catalogue in this repo, signed at deploy and served with the UI.
May it move to its own repo and Worker, signed by its own pipeline under a new registry key?**
Recommend yes, with a new key (`CITADEL_REGISTRY_MLDSA_SEED`, held like the release key): a catalogue that
changes only with a stack deploy cannot ship an app fix without one. *Blocks step 1.*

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

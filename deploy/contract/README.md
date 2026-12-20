# The deployment contract

What every deployment of the tenant service is, independent of who hosts it. Cloudflare,
wrangler, Terraform and GitHub Actions are one **adapter** of it
([`deploy/adapters/cloudflare`](../adapters/cloudflare), runbook
[`deploy/tenant-worker/DEPLOY.md`](../tenant-worker/DEPLOY.md)); they derive from this directory
and never restate it.

| File | What it is |
|---|---|
| [`contract.json`](contract.json) | the data: the ports every environment binds, resources, invariants, smoke obligations |
| [`environments/`](environments) | each deployed environment, rendered by portolan from `deploy/profiles/<name>.toml`; never edited |
| [`environments.mjs`](environments.mjs), [`contract.mjs`](contract.mjs) | one rendered environment as the contract states it; the contract assembled and refused if it breaks a rule |
| [`contract.schema.json`](contract.schema.json) | its shape (a JSON Schema subset, interpreted by [`schema.mjs`](schema.mjs)) |
| [`rules.mjs`](rules.mjs) | the rules beyond the shape, and every value an environment implies |
| [`pointer.schema.json`](pointer.schema.json), [`pointer.mjs`](pointer.mjs) | a pointer: what one environment runs |
| [`promotion.mjs`](promotion.mjs) | whether a pointer may move |
| [`migrations.mjs`](migrations.mjs) | expand/contract for the control database's migrations |
| [`artifact.mjs`](artifact.mjs) | an artifact's identity: commit and content digest |
| [`smoke.mjs`](smoke.mjs) | what every deployed environment must answer, derived |
| [`port.mjs`](port.mjs), [`pipeline.mjs`](pipeline.mjs) | the port an adapter implements, and the pipeline over it |
| [`conformance.mjs`](conformance.mjs) | the checks any adapter must pass |

Everything but the JSON and `contract.mjs`, which reads it, is pure: no file, network or
provider call (SBIO). The adapter gathers facts and performs effects; these modules decide.

## Environments

The profiles in `deploy/profiles/` are the only per-environment source (owner decision P2).
`portolan render` writes `environments/<name>.json` from each deployed profile, and CI fails when
one differs from its profile. A secret's role is the `secret_role` of the contract port whose
binding names it, so the two cannot disagree.

Each environment states: its **label** (its name, which the page's `citadel-deployment` meta
carries), its **apex** host, whether it **bills** and whether it is **indexed**, its **source**
(what decides what it runs), its **compute** (the runtime's name), its **data stores** (the
control database), its **agent** (how the agent for it is distributed, and its data directory)
and its **secrets** by name and role (never values), each required or optional.

Derived, never stated (rules.mjs `environmentOf`), so they cannot disagree with the apex:
tenant hosts are `<slug>.<apex>`; the public origin and the agent's allowed origin are
`https://<apex>`; the agent's tenant-host suffix is `.<apex>`; the bot check's hostname is the apex.

The two today: **staging** (`staging.avarok.net`, source `main-head`, no billing, not indexed,
the staging agent built as a CI artifact) and **production** (`work.avarok.net`, source
`pointer` at `deploy/environments/production.json`, verified by staging, billing, the released agent).

## Resources

Every environment needs each of these; an adapter provides each one, and conformance checks it does:

| id | needs |
|---|---|
| `compute` | a runtime serving the apex and every tenant host, with durable state per tenant |
| `control-db` | a relational database, migrated before the code that reads it |
| `dns-apex`, `dns-wildcard` | the apex and every tenant host routed to the compute |
| `tls` | one certificate covering the apex and its one-label wildcard |
| `bot-check` | a bot check that accepts the apex as a hostname |
| `secret-store` | the environment's secrets, by name, outside the repository |
| `ci-environment` | a CI environment named as the environment, holding its deploy credential |

## Invariants

- **build-once**: one job builds the artifact from a commit; deploys download it and never build.
- **digest-addressed**: an artifact is its commit plus the SHA-256 of a manifest of every file
  in it; a deploy recomputes the digest and refuses a mismatch.
- **runs-its-pointer**: a `main-head` environment runs main's head; a `pointer` environment
  runs exactly the commit and digest its pointer file names, and deploys when that file changes.
- **verified-before-promotion**: a pointer may name only a commit on main that its
  `verified_by` environment deployed and verified (a `success` in its deployment log) with the
  same digest and agent version, whose artifact is still stored with that digest.
- **rollback-is-a-revert**: rolling back is reverting the pointer change; nothing in CI writes
  a pointer.
- **expand-contract**: a migration only adds, unless the statement is annotated
  `-- contract: <why the previous code no longer needs it>` on the line above it.
- **no-payments-without-billing**: an environment that does not bill holds no payments secret
  and no payment setting (staging takes no payments).
- **no-cross-env-fallback**: no environment's configuration names another's hosts, stores or
  compute (PCND: a missing value is an error, never another environment's value).

## Pointers and promotion

A pointer is `{"environment", "sha", "digest", "agent_version"}`, exactly those keys, no defaults.
Production's is the committed file; staging's is the newest `success` in its deployment log,
in the same shape (staging tracks main's head and records each deployment rather than having CI
commit a file, which would be a master push of its own and need a token that writes to master).

`promotion.mjs` decides a change to a pointer file: it must change that file and nothing else,
in the form `formatPointer` writes, never delete it, and pass `promotionProblems`. A rollback is
a revert, judged by the same rules: the earlier commit was verified once and still is.

## Smoke obligations

Derived from each environment (smoke.mjs), never hand-written: the apex page's meta tags carry
this environment's control plane, label, billing and tenant domain; its CSP allows the bot
check's script origin (the adapter's one value here); a plain request to a tenant host is `426`;
a non-indexed environment serves `robots.txt` disallowing all and marks answers `noindex`, an
indexed one does neither; the apex serves the artifact's own `version.json`.

## The port

`port.mjs` lists the operations; `pipeline.mjs` is the only caller:

`describe`, `build`, `hashFiles`, `uploadArtifact`, `fetchArtifact`, `artifactVersion`,
`preflight`, `migrate`, `deploy`, `smoke`, `recordDeployment`.

`buildArtifact` builds and stores once. `deployPointer` fetches and verifies the artifact,
derives the smoke obligations, logs `in_progress`, then preflight, migrate (expand first),
deploy, smoke, and logs `success` or `failure`. The smallest complete adapter is the in-memory
one in [`test/pipeline.test.mjs`](test/pipeline.test.mjs).

## Conformance

`conformance(contract, schema, description)` returns a list of problems per check; an adapter
conforms when every list is empty. The description is the adapter's account of itself:

- `environments.<name>`: `compute`, `label`, `hosts`, `controlDb`, `controlHost`,
  `publicOrigin`, `allowedOrigins`, `botCheckHostnames`, `requiredSecrets`, `paymentSettings`,
  `ciEnvironment`, `agent` (`origin`, `tenantHostSuffix`, `dataDir`), `infra` (`dnsHosts`,
  `tlsHosts`, `botCheckHostnames`, `controlDb`, `ciEnvironment`), and `values` (every string
  its configuration holds);
- `pipeline`: `builders`, `deployers` (`env`, `source`, `pointer`, `trigger`, `builds`,
  `verifiesDigest`), `promotionGates` (`pointer`, `verifier`, `onPullRequest`), `pointerWriters`;
- `migrations` (`name`, `text`) and `handWrittenSmoke`.

The checks: the contract validates; every contract environment has the adapter's configuration
for every resource; nothing in it falls outside the contract; each invariant holds; smoke is
derived. [`test/conformance.test.mjs`](test/conformance.test.mjs) proves each check refuses the
description that breaks it.

## Adding an adapter (AWS, self-hosted, ...)

1. Implement every port operation (`assertPort` names what is missing).
2. Write its `describe`, and run `conformance` on it in its own test, as
   [`../adapters/cloudflare/test/conformance.test.mjs`](../adapters/cloudflare/test/conformance.test.mjs) does.
3. Generate (preferred) or check its configuration from `environmentOf`, never restate a value.

Nothing in this directory changes for a new adapter. A rule that seems to need changing for one
is a change to the contract, made for every adapter at once.

## Adding an environment

Add it to `contract.json`; the rules say what else it needs (for a pointer environment, its
verifier). Then each adapter: for Cloudflare, an entry in `adapter.json` and
`node deploy/adapters/cloudflare/generate.mjs` (DEPLOY.md "Adding an environment").

## Tests

```sh
node --test deploy/contract/test/*.test.mjs                 # the rules; no install needed
node --test deploy/adapters/cloudflare/test/*.test.mjs    # the Cloudflare adapter's conformance (npm ci --prefix deploy/tenant-worker)
```

# Staging: staging.avarok.net

A second deployment of the same Worker, for trying a branch before it reaches `work.avarok.net`.
It is `[env.staging]` in `wrangler.toml` and nothing else: every value staging needs is repeated
there, because wrangler does not inherit vars, routes, D1, Durable Objects or the cron into an
env (`test/staging-config.test.mjs` fails when a production var is missing from it).

| | production | staging |
|---|---|---|
| Worker | `citadel-tenant` | `citadel-tenant-staging` (its own Durable Object namespace) |
| Hosts | `work.avarok.net`, `<slug>.work.avarok.net` | `staging.avarok.net`, `<slug>.staging.avarok.net` |
| D1 | `citadel-control` | `citadel-control-staging` |
| `DEPLOYMENT` | `production` | `staging` |
| Billing | Stripe test mode | off: paid creation, the portal and the webhook answer `403 billing-disabled` |
| Workspaces | free, paid, coupons | free, and paid tiers through a comp grant only |
| Indexing | indexed | `robots.txt` disallows all; every answer carries `X-Robots-Tag: noindex, nofollow` |
| Page | no banner | a "Staging" banner (`citadel-deployment` meta tag) |
| `/create` human check | Turnstile | Turnstile, or the staging password's proof (below) |
| Relay (TURN) | our servers (`TURN_POOL`) and Cloudflare's | Cloudflare's only (`TURN_POOL = "[]"`) |
| Agent | the released agent, origin `https://work.avarok.net` | the in-page agent; a staging build from source (below) |

Billing is off because the deployment says so (`control/deployment.mjs`), not because the Stripe
secrets happen to be unset: a staging Worker that IS given a Stripe setting refuses to start.

## Before the first deploy

Done on 2026-10-23 (owner-approved): the D1 database (its id is in `[[env.staging.d1_databases]]`),
the proxied `AAAA` records `staging` and `*.staging` to `100::`, an Advanced Certificate for
`staging.avarok.net` and `*.staging.avarok.net` (Universal SSL does not cover the second-level
wildcard), `staging.avarok.net` on the production Turnstile widget, the `citadel-tenant-staging`
Worker with its first secrets, and a GitHub environment `staging` (it inherits the org secrets
`CITADEL_CF_DEPLOY_TOKEN` and `CITADEL_APP_SIGNING_SEED_HEX`; it must never be given
`STRIPE_TEST_RESTRICTED_KEY`).

Secrets (`cfw` is DEPLOY.md step 1's helper; every command takes `--env staging`; values come from
a file on stdin, never an argument):

| Secret | Required | Value |
|---|---|---|
| `TURNSTILE_SECRET` | yes | the production widget's secret (shared, see below) |
| `CITADEL_SUPPORT_MLDSA_PUBLIC_KEY` | yes | staging's own support keypair's public half |
| `CONTROL_SERVER_KEY_SEED` | yes | staging's own: 32 CSPRNG bytes as hex; set `CONTROL_SERVER_KEY_ISSUED_AT` in `[env.staging.vars]` to when it was made |
| `STAGING_PROOF_SALT`, `STAGING_PROOF_VERIFIER` | no (the proof is off without both) | see "The staging password" |
| `TURN_KEY_ID`, `TURN_KEY_API_TOKEN` | no | Cloudflare's relay key (shared, see below) |
| `CITADEL_ADMIN_MLDSA_PUBLIC_KEY` | no | for comp coupons |

`deploy.sh --env staging` refuses while `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` or
`STRIPE_PORTAL_CONFIGURATION` exists on the staging Worker, and `--env production` refuses while
`STAGING_PROOF_SALT` or `STAGING_PROOF_VERIFIER` exists on production's (deploy-targets.mjs).

## What staging shares with production (a known risk)

- **`TURNSTILE_SECRET`**: staging is a hostname of the production widget, so it holds production's
  secret. Anyone who can read staging's secrets can verify tokens as production. A staging widget
  of its own (its own site key in `[env.staging.vars]`, its own secret) separates them.
- **`TURN_KEY_ID` / `TURN_KEY_API_TOKEN`**: Cloudflare's relay key is production's; staging's
  relay use is billed and rate-limited with production's. A second Realtime TURN key separates them.
- **`CITADEL_CF_DEPLOY_TOKEN`**: one token deploys both. A workflow run from any branch with
  that secret could deploy production; a staging-only token (the staging routes, Worker and D1)
  in the `staging` environment would limit that.
- **`CITADEL_APP_SIGNING_SEED_HEX`**: the first-party apps staging provisions are signed with
  production's key, which is what makes them the same apps.

Our own TURN servers' secrets are NOT shared: staging lists none (`TURN_POOL = "[]"`).

## The staging password

Owner decision (2026-12-17): on staging, `/create`'s human check also passes for whoever proves
the staging test password, so post-deploy browser tests can create workspaces. The password never
leaves the machine it is typed on. The page (on staging, with the salt it is served in
`<meta name="citadel-staging-proof-salt">`) computes `token = SHA3-256(password || salt)` and
sends the token's hex as `staging_proof`; the Worker holds `verifier = SHA3-256(token)` and the
salt as staging secrets and compares in constant time (`control/staging-proof.mjs`, its only
reader). Without a proof, or with the proof turned off, Turnstile decides as before.

It cannot pass on production, by three guards each enough on its own: `STAGING_PROOF = "on"`
exists only in `[env.staging.vars]` (test/staging-config.test.mjs); the Worker ignores the flag
and the secrets on any deployment whose rule does not allow the proof (`control/deployment.mjs`),
both when reading its configuration and again for each request; and `deploy.sh --env production`
refuses while either secret exists there. `test/staging-proof.test.mjs` holds all of it.

Setting it (the operator holds `bypass.json` = `{salt, verifier}` in a 0600 file; neither value is
ever committed, printed or passed as an argument):

```sh
node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0)).salt)' < bypass.json \
  | cfw secret put STAGING_PROOF_SALT --env staging
node -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(0)).verifier)' < bypass.json \
  | cfw secret put STAGING_PROOF_VERIFIER --env staging
```

## Deploying

Automatically: the production "Deploy" run's last job, once production has deployed and verified,
dispatches "Deploy staging" with the commit it deployed; staging then builds it with the same action,
build and gates (`deploy-staging.yml`). It is a dispatch, not a `workflow_run` trigger: Deploy is
itself dispatched, GitHub starts no `workflow_run` from a run the workflow token started, and the
trigger that stood here never fired (staging stayed on hand deploys until 2026-12-25). By hand: Actions,
"Deploy staging", Run workflow, with `ref` set to a branch or commit. Or from a machine that has the
signed first-party apps (`CITADEL_FIRST_PARTY_SIGNED_DIR`, DEPLOY.md):

```sh
cd deploy/tenant-worker
./deploy.sh --env staging --dry-run
CITADEL_CF_TOKEN_FILE=~/cf-token.txt ./deploy.sh --env staging
```

`deploy.sh --env staging` runs production's steps with staging's values (deploy-targets.mjs):
the same build and gates; the staging D1 id must be real; no Stripe audit (and
`CITADEL_STRIPE_KEY_FILE` must be unset); the required secrets set and the forbidden ones absent;
`d1 migrations apply citadel-control-staging --remote`; `deploy`, both with `CLOUDFLARE_ENV=staging`;
the smoke against `staging.avarok.net`, whose page must say `citadel-deployment=staging`.

## The staging agent

A production agent accepts only pages from `https://work.avarok.net` and treats only
`<slug>.work.avarok.net` as hosted workspaces, so it cannot drive staging; staging pages use the
in-page agent, which takes its tenant suffix from the page (`citadel-tenant-domain`). A staging
agent build in CI (a workflow artifact without the self-updater, never a release) is deferred to a
later change with the promotion pipeline. From source:

```sh
cargo run -p citadel-workspace-internal-service -- --bind 127.0.0.1:12345 --backend filesystem \
  --allowed-origins https://staging.avarok.net --tenant-host-suffix .staging.avarok.net \
  --stun-servers stun.cloudflare.com:3478,stun1.l.google.com:19302,stun4.l.google.com:19302
```

Run it with its own `--data-dir` if a production agent shares the machine, and stop that one
first: both bind `127.0.0.1:12345`.

Passkeys made on staging are staging's: the page's RP ID is its own host.

# Part 5: charging, trust and safety, privacy, operations

Design level only. No Stripe or Cloudflare API was called for this design.

## 5.1 How a business charges its customers

**Recommendation: Stripe Connect, Accounts v2, direct charges.**

- **Direct charges** put the charge on the connected account, which is merchant of record and whose
  balance takes refunds and chargebacks; the platform takes `application_fee_amount`; Stripe says
  this "works best for platforms that provide software as a service"
  (https://docs.stripe.com/connect/charges). Destination charges and separate transfers make the
  platform merchant of record and put refunds and disputes on the platform balance (same page),
  which is the wrong risk for Avarok to carry for third-party APIs.
- **Accounts v2** is GA for Connect users (https://docs.stripe.com/connect/subscriptions). Use the
  `merchant` configuration for the business and the `customer` configuration for its customers
  (https://docs.stripe.com/connect/accounts-v2).
- **Responsibilities**: recommend `fees_collector = stripe`, `losses_collector = stripe`, so Stripe
  prices the business and owns negative balances. These "cannot be changed after they are set"
  (https://docs.stripe.com/connect/accounts-v2/connected-account-configuration), so this is decision
  D9 and must be settled before the first account exists. With Stripe pricing the users, the platform
  pays no Connect fees; with platform pricing it is $2 per monthly active account plus 0.25% + 25c
  per payout (https://stripe.com/connect/pricing).
- **Price kinds** a business can attach to a manifest price id (amounts set in the Endpoints page and
  created as Prices on the connected account):
  1. **metered**: per unit (request, or `out.meter` units), billed monthly in arrears;
  2. **subscription with an included allowance**: a monthly fee, N units included, overage metered;
  3. **free with a quota**: no Stripe object, the dispatcher counts and refuses past the quota.
  Prepaid credits are a later phase. One-off purchases are out of scope.
- **Avarok's fee**: `application_fee_percent` on each subscription invoice, 0-100 with two decimals,
  taken from the invoice total (https://docs.stripe.com/connect/subscriptions). The rate is the
  owner's decision (D11). Note the doc's warning: on disconnect, direct-charge subscriptions keep
  running and the platform keeps collecting its fee unless it is removed, so account deactivation
  must remove the fee.
- **Customer self-service**: the tenant host's reserved path `/.citadel/billing` (dispatcher-owned, not
  customer code) runs Checkout and the customer portal on the business's connected account, then
  issues the customer's API key. The business's customers never see a Citadel workspace.

### Metering

- The dispatcher counts billable units per (deployment, customer, price) in the quota Durable
  Object (part 3.5) as absolute per-period totals, the pattern of `control/meter.mjs:1-9`.
- A cron in `citadel-endpoints-control`, like the tenant monitor (`control/monitor.mjs:92-104`),
  reports totals to the connected account's meter with an idempotent identifier. Meter events sent
  with the `Stripe-Account` header get the regular 100 operations per second, not the 1,000/s meter
  limit, and timestamps must be within 35 days
  (https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api). Aggregating
  per period and reporting every 15 minutes keeps the call rate at one per active customer per run.
  Whether the high-throughput v2 meter event stream works on connected accounts was not confirmed;
  the design does not need it.
- Meters cannot be changed after creation except their display name
  (https://docs.stripe.com/billing/subscriptions/usage-based/meters/configure): one meter per
  (connected account, price id), created when the price is first configured.

## 5.2 How Avarok's own costs are recovered

Endpoints cost Avarok WfP fees: $25/month base; 20M requests included then $0.30 per million;
60M CPU-ms included then $0.02 per million CPU-ms; 1,000 scripts included then $0.02 each
(https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/platform/pricing/),
plus custom hostnames past 100 (part 8.2). Following the existing billing model:

- **Tier entitlement** in `billing/tiers.json`: `endpoints` (count of live deployments) and
  `endpoint_requests` (monthly included), proposed Free 0, Team 3 / 1M, Business 20 / 10M
  (decision D6).
- **Add-on** `endpoints` (per pack of deployments) via the add-on table: "a new add-on is a
  tiers.json entry plus one line here" (`control/addons.mjs:1-25`).
- **Metered overage** `endpoint-requests-overage`, a second `metered` entry beside `relay-overage`
  (`tiers.json:171-174`), reported by the same monitor path. This bills the **workspace**, on
  Avarok's own Stripe customer, independently of what the business charges its customers.

## 5.3 Trust: who may deploy, review, signing, kill switch

- **Who may deploy**: a workspace on a paid tier, by a member holding a new permission
  `EndpointManage` (Owner and Admin by default, editable like other roles). Charging customers also
  needs a completed Connect onboarding. Free workspaces cannot deploy (abuse economics).
- **Signing**: the author signs the manifest (which hashes `app.wasm`), as for any app; the
  **Registry Authority countersigns** only after automated review: manifest schema, ABI import set
  (no undeclared imports), size caps, route table, egress hosts not on a deny list (Avarok's own
  domains, `local.avarok.net`, link-local), and a malware/known-bad hash check. An endpoint release
  with a new egress host or auth mode gets a **human review** for third-party publishers in phase 3
  (decision D5). The deploy step refuses a release without both signatures.
- **Kill switch**, four levels, all enforced in the dispatcher before the user Worker runs and none
  cached: global (all endpoints), tenant, deployment, version. A suspended tenant (control plane
  call, part 3.7) is a tenant switch. Removal uses WfP tags (up to 8 per script) to bulk-delete a
  tenant's scripts (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/tags/).
- **Abuse**: every tenant-host response carries `X-Citadel-Endpoint: <deployment id>`; every
  tenant host serves a report form at `/.citadel/report` and an `abuse@` address in
  `/.well-known/security.txt`; a report can pause a deployment pending review. `site` releases get
  the look-alike checks of part 7.3, since the public face shares the UI's domain.
  The Customer Terms (text SSOT `citadel-workspace-types/src/terms.rs`, version checked by
  `deploy/tenant-worker/control/customer-terms.mjs:1-6`) gain an acceptable-use section for
  endpoints, which is a terms version bump.

## 5.4 Privacy, logs, and what an endpoint can see

What an endpoint **can** see: the requests sent to it (TLS ends at Cloudflare, so these are not
end-to-end encrypted), the `PublicCaller` the dispatcher hands it, its own storage, its own secrets,
and responses from its allowlisted hosts.

What it **cannot** see, by construction: anything in the workspace. No binding, no session, no key.
In phase 6, an opt-in `workspace.channels.read` port may let an endpoint read the channels it is
granted, because **channels are server-readable** (part 1.7). **DMs, calls, files and live
documents are end-to-end encrypted, the server holds no keys for them, and no endpoint port can
ever expose them.** The consent dialog and the public docs say exactly that.

**The honest claim**, to add to the product copy: "Endpoints are ordinary HTTPS services run by the
workspace's owner on Avarok's infrastructure. They are not end-to-end encrypted, and they cannot read
your direct messages, calls, files or documents."

**Logs**, privacy first:
- Avarok keeps per request: time, deployment, route id (not the path), status, duration, CPU ms,
  bytes, units metered, auth mode, and a keyed hash of the IP for 7 days. No bodies, no query
  strings, no headers.
- The business may turn on its own logs (Workers Logs per script with a head sampling rate, scoped
  by `$metadata.service`;
  https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/configuration/observability/),
  shown only to its `EndpointManage` holders, retained 7 days. Whatever the handler logs is the
  business's responsibility, which the acceptable-use terms say.

## 5.5 Ops: deploy, versions, rollback, observability

- **Deploy**: the endpoints control service holds a Cloudflare token scoped to the dispatch
  namespaces only. On a countersigned release it generates the user Worker (part 3.3), uploads it as
  a **new script per version** (`ep-<deployment>-<version>`), sets bindings and secrets, then flips
  the deployment's live-version pointer in its D1. Uploads go through a queue: the API allows 1,200
  requests per 5 minutes per user and blocks for 5 minutes past it
  (https://developers.cloudflare.com/cloudflare-for-platforms/workers-for-platforms/platform/limits/).
- **Versioning and rollback**: WfP has no gradual deployments for user Workers (same page), so the
  pointer flip is the deploy and flipping it back is the rollback, instant and without an upload.
  The last 3 versions' scripts are kept; older ones are deleted. A registry yank (encapsulation 3.6)
  of a version flips every deployment on it to the highest non-yanked version.
- **Platform rollouts**: the dispatch Worker, egress Worker and `host.mjs` deploy from the parent
  repo's `deploy.yml` after the site (a new job; the tenant Worker's ordering is untouched). A new
  `host.mjs` regenerates scripts lazily on each deployment's next version, or by a batched rebuild.
- **Observability**: per-deployment requests, errors and CPU quantiles from GraphQL
  `workersInvocationsAdaptive` filtered by script; Analytics Engine for units and revenue
  attribution; namespace-wide Logpush for Avarok's own incident work (observability page above).

## 5.6 Self-hosting

The source-build stack has no Cloudflare, so it cannot use WfP. Proposed, phase 7:

- An `endpoint-host` binary: the ABI host on **wasmtime** (or the wasmi host of
  `apps/sdk-fixtures/harness`, which already implements the ABI), the same dispatcher logic compiled
  from shared crates (route match, auth, CORS, header rules, `citadel-app-net-policy`), one wasm
  instance per request with fuel/epoch limits, run as its own container behind the self-hoster's
  server host, with the same reserved paths, header firewall and sandbox policy (part 4); the
  firewall rules are one shared crate so the hosted and self-hosted paths cannot drift.
- **Not workerd**: its README says "`workerd` is not a hardened sandbox" and to "run possibly-malicious
  code inside a virtual machine or another secure sandbox" (https://github.com/cloudflare/workerd).
- The self-hoster is its own Registry Authority (a configured countersigning key; no default, PCND)
  and uses its own Stripe account directly; Avarok is not in its payment path.

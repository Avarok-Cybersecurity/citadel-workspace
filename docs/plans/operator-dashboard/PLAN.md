# Operator stats dashboard: plan

Owner decisions: `~/.claude/.../memory/operator-dashboard-decisions-2026-12-18.md`. Ships in the
batch after agent 0.15.30. Read-only; counts and aggregates only.

## Shape

```
browser page (/operator)  --InternalServiceRequest::OperatorStats-->  owner's local agent
                                                                      | holds <data dir>/operator-key
                                                                      | builds nonce, expiry, audience
                                                                      | signs (ML-DSA-65, operator domain)
                                                                      v
                                              POST https://<tenant host suffix>/api/operator/<route>
                                                                      | control Worker verifies only
                                                                      v
                                      D1 snapshot (cron)  |  live objectStats RPC per tenant ("Fetch new")
```

The page never sees the key or a signature: the agent answers with the control plane's status and
JSON body only. An agent without the key answers `NotAvailable` without touching the network, and
the page shows a neutral "not available" state.

### Where it lives (deviation to confirm, open question 1)

A Citadel app today is an *install in a workspace*: a first-party glue app (Calendar) is
provisioned into **every** tenant workspace (`kernel/apps/first_party.rs`, glue releases install
workspace-wide) and needs a signed module (`scripts/lib/sign-first-party-apps.mjs`). Packaging the
dashboard that way would put an "Operator" app in every customer's workspace. So this batch ships it
as a lazily loaded page of the UI bundle at `/operator`, reached through the agent the way apps
reach it (an agent port, `requestResponse`), with no entry point shown unless the local agent says
it holds an operator key. Moving it under the app registry later is a mount change only.

## Signed-request format (`citadel-support-signature/src/operator.rs`)

Same envelope and checks as support/admin (`verify.rs`), own domain and own key:

- body: `{ "payload": "<OperatorRequest JSON text>", "signature": "<3309-byte ML-DSA-65, hex>" }`
- signed bytes: `b"citadel-operator-read-v1\0" || payload`
- payload: `{ audience, nonce (16 bytes hex), expires_at_ms, action }`,
  `action` is `"read_snapshot"` or `"fetch_live"` (nothing else parses).
- agent lifetime 60 s; verifier refuses expired or > 5 min (`MAX_LIFETIME_MS`).
- nonce claimed in D1 `support_nonces` after the signature verifies: served once.
- a support or admin signature never verifies as operator (domain bytes differ), even same key.
- key: Worker secret `CITADEL_OPERATOR_MLDSA_PUBLIC_KEY` (3904 hex), separate from support/admin.

## Endpoints (control host)

| Route | Action | Answer |
|---|---|---|
| `POST /api/operator/snapshot` | `read_snapshot` | 200 snapshot JSON (below) |
| `POST /api/operator/fetch` | `fetch_live` | 200 `{ live }`, or 429 `{ retry_after_ms }` |

**Every refusal before the request is proven the operator's** (no key configured, oversize,
unsigned, malformed, wrong key, wrong domain, wrong audience, expired, replayed nonce, wrong route)
answers the byte-identical `404 {"error":"not-found","detail":"no such route"}` that an unknown
`/api/*` path gets, so the server reveals nothing, not even that the routes exist. The reason is
logged (`console.warn`, no body, no key).

Snapshot (D1 only, no object woken):

```
{ generated_at_ms, as_of_ms,                      // as_of = newest monitor sample
  workspaces: { active, suspended, pending, by_tier: {tier: n} },
  accounts:   { total, by_workspace: [{ workspace: slug, tier, accounts, sampled_at_ms }] },
  activity:   { by_workspace: [{ workspace, period_start, active_seconds, peak_connections }] },
  relay:      { by_workspace: [{ workspace, relay_bytes, turn_bytes, turn_refused_bytes,
                                 relay_gb_included, overage_gb, overage_gb_reported }],
                turn_servers: [{ server_id, failures, checked_at_ms }],        // no detail text
                turn_bytes_by_server_7d: [{ server_id, bytes }] },
  growth:     { daily: [{ day, workspaces, accounts }], new_workspaces_7d, new_accounts_7d },
  bug_reports:{ total, by_day: [{ day, count }], by_surface: [{ surface, count }],
                app_versions: [{ version, count }], agent_versions: [{ version, count }] } }
```

Live (`fetch_live`, rate limited to one per 60 s across the deployment by an atomic D1 gate):
`{ fetched_at_ms, workspaces: [{ workspace, reached, connections_now, accounts,
peak_connections, active_seconds }] }`, projected field by field from `objectStats` (never the
connection list, claim fingerprint or display name).

Versions in use: nothing records them per connection today; problem reports already carry the app
build and the agent version (`context` keys `build`, `agent`), so the snapshot counts those,
version-shaped values only (anything else counts as `other`). Labelled "seen in problem reports".

## Migration `0022_operator_daily.sql`

- `operator_daily (day TEXT, tenant_id TEXT, tier TEXT, accounts INTEGER, sampled_at INTEGER,
  PRIMARY KEY (day, tenant_id))`: append-only, `INSERT ... ON CONFLICT DO NOTHING`, written by the
  existing monitor (`monitor.mjs` census step) once per tenant per UTC day.
- `operator_fetch_gate (id INTEGER PRIMARY KEY CHECK (id = 1), at_ms INTEGER)`: the Fetch-new limit.

The monitor's cron runs every 15 minutes (`*/15`), so a day's row is the first sample after 00:00
UTC, and "as of" is at most ~15 minutes old.

## Operator key provisioning (the owner runs; nothing here touches the real key)

`scripts/operator/provision-operator-key.sh --data-dir <agent data dir> --env production|staging`
(needs `CITADEL_CF_TOKEN_FILE`, as DEPLOY.md's `cfw` does):
1. builds `tools/operator-key` and runs `operator-key keygen <data dir>/operator-key`: a new 32-byte
   seed, mode 0600, never overwriting; prints only the PUBLIC key. If the file exists, its public
   key is read (`operator-key public`) instead, so a run whose step 2 failed can be repeated;
2. pipes that public key on stdin to `wrangler secret put CITADEL_OPERATOR_MLDSA_PUBLIC_KEY`
   (never an argument, never echoed);
3. the owner restarts the agent, which loads `<data dir>/operator-key` at start (refusing to start
   if the file is group/world readable or malformed).

The agent derives the control origin from the tenant host suffix it already states
(`https://<suffix>`): no new setting.

## Files

- `citadel-support-signature/src/{lib.rs, operator.rs, operator_tests.rs}`, `examples/operator_fixtures.rs`
- `deploy/tenant-worker/server-wasm/src/{lib.rs, operator.rs}`
- `deploy/tenant-worker/control/{operator.mjs, operator-snapshot.mjs, operator-live.mjs,
  operator-store.mjs, support-verifier.mjs, http.mjs, dispatch.mjs, monitor.mjs}`,
  `control/migrations/0022_operator_daily.sql`, `vitest.config.mjs`, `test/operator*.test.mjs`,
  `test/fixtures/operator-requests.json`
- agent: `citadel-internal-service-types/src/{operator_stats.rs, lib.rs}`, kernel
  `requests/{operator_stats.rs, mod.rs}`, `kernel/{mod.rs, operator.rs}`; wrapper
  `citadel-workspace-internal-service/src/{operator_key.rs, main.rs/run.rs}`
- `tools/operator-key/`, `scripts/operator/provision-operator-key.sh`
- UI: `src/lib/operator/*`, `src/components/operator/*`, `pages/Operator.tsx`, `app-route-paths.json`,
  `app-routes.tsx`, `DocumentTitle.tsx`, `timeout-constants.ts`; the way in is a link on `/agent`
  (`OperatorLink`), rendered only when Probe answers 200
- root `Cargo.toml`: `tools/release-sign` excluded from the workspace (it is its own workspace;
  the agent now depends on it for the key file)
- TS bindings regenerated; the committed wasm client `pkg/` must be rebuilt by the
  `wasm-rebuild-diff` workflow before release (a Mac build never matches).

## Tests (TDD) and negative controls

Worker: unsigned, wrong key, support/admin-domain signature by the same key, tampered, wrong
audience, expired, replayed nonce, wrong route, unconfigured key: each answers the not-found bytes
and reads/wakes nothing. Rate limit: second Fetch inside 60 s is 429, after 60 s served. Daily
table: second sample the same day keeps the first. Snapshot contains no slug-free personal field
(asserted by key allowlist). Agent: no key -> `NotAvailable` with no request made; key -> signed
body verifies with the operator verifier and the response carries no signature. UI: neutral state
without key; snapshot time shown in UTC; Fetch-new states (idle, fetching, rate limited, failed);
390x844 layout single column.

## Known limits

- TLS (owner decision 2026-12-18): the agent has ONE crypto backend, aws-lc-rs
  (`citadel-workspace-internal-service/src/agent_tls.rs`), installed as the process default as
  `main`'s first step. The control-plane HTTPS is X25519MLKEM768 only, and a server without
  ML-KEM is refused before the read is sent. The browser transports (legacy wss bridge,
  WebTransport) are handed the provider explicitly, and identity pinning (citadel_wire
  `quic_identity`) uses the installed one. The process provider offers X25519MLKEM768 first and
  X25519 second, because the workspace server's rustls has ring alone (no ML-KEM): a PQ-only
  process default would cut the agent off from every workspace server and the local stack.
  Moving the process default to PQ-only needs the workspace server on an ML-KEM provider first.
- Versions in use come from problem reports only; a per-connection version census would need a
  protocol field.

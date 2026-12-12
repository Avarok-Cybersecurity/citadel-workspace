# Contract: pq-oauth, signing in to outside apps with a workspace account (FROZEN 2026-12-12)

Owner decisions: memory `pq-oauth-decisions-2026-12-12` (D1, D2, D3 and D10 overridden; every
other recommendation of the design accepted), plus two binding clarifications from 2026-12-12:

- the pop-up **always** asks for the workspace account's credentials (password or passkey), and an
  existing session can never approve an app (§2.3);
- an attempt is single use, lives at most as long as a code, and is bound to the client, the
  redirect or origin and the PKCE challenge it was created with.

Formats (ID token, PKCE, PQ-DPoP, client assertion, pairwise subject, opaque tokens): `formats.md`.
Implementations: `citadel-identity::oauth` (every format, SSOT), the kernel
(`kernel/external_apps/`), the tenant Worker (`control/oauth-*.mjs`), the pop-up
(`citadel-workspaces/src/oauth-popup/`), the library (`citadel-pq-oauth`, its own repo).

## 1. Parties and hosts

`W` is the workspace's canonical domain, e.g. `stealth.work.avarok.net`; the issuer is `W`.
Everything the app and the pop-up reach is on `https://W` (D1, D2):

| Route | Who calls it | What it is |
|---|---|---|
| `GET /.well-known/citadel` | the library | the workspace key (exists; unchanged) |
| `GET /.well-known/citadel-oauth`, alias `GET /.well-known/openid-configuration` (D14) | the library | discovery (§6) |
| `GET /.citadel/authorize?…` | the app opens it in a pop-up | the consent pop-up (the UI bundle) |
| `POST /.citadel/oauth/attempt` | the pop-up only (same origin) | opens an attempt (§2.2) |
| `POST /.citadel/oauth/token` | the app | code or refresh exchange (§3) |
| `GET /.citadel/oauth/userinfo` | the app, `Authorization: Bearer cwt_…` | the effective grants' data (§4) |
| `POST /.citadel/oauth/revoke` | the app | RFC 7009 shape (§5) |
| `POST /.citadel/oauth/introspect` | confidential clients | RFC 7662 shape (§5) |

The app never talks to anyone's agent. Request bodies are JSON (`content-type: application/json`)
or `application/x-www-form-urlencoded`; both decode to the same field map, every field a string,
each at most once, unknown fields refused. Answers are JSON with `cache-control: no-store`.
CORS: `Access-Control-Allow-Origin` is the request's `Origin` exactly when that origin is one of
the client's registered origins; never `*`, never credentials.

## 2. The authorize leg

### 2.1 The pop-up link

```
https://W/.citadel/authorize?client_id=cwa_…&grants=profile%20renew
  &code_challenge=<43 b64url>&code_challenge_method=SHA3-256&state=<b64url>&nonce=<b64url>
  &response_mode=web_message&origin=https://app.example
```

- Exactly these parameters, each once. `scope` is accepted in place of `grants` (D14), never both.
- `grants`: space-separated grant ids (`formats.md` §1), 1..=7, no repeats. An unknown id is
  `invalid_grant_id`, never ignored.
- `state` and `nonce`: 16..=64 base64url characters.
- `response_mode` is `web_message` with `origin`, or `query` with `redirect_uri` (D6), never both.

### 2.2 Attempt (before the credentials)

When the person submits the sign-in form, the pop-up posts the link's query string unchanged:
`POST /.citadel/oauth/attempt {query}` → `{attempt: "cwp_…", expires_in}`, or 400 with
`{error}` from: `invalid_request`, `invalid_grant_id`, `unknown_client`, `client_disabled`,
`origin_not_registered`, `redirect_not_registered`, `unsupported_challenge_method`.

The kernel parses the query itself (`citadel-identity::oauth::AuthorizeRequest::parse`, the one
parser) and stores `SHA3-256(attempt) → {client_id, grants, code_challenge, nonce, return target
(origin or redirect_uri), created_at}`. An attempt lives `ATTEMPT_TTL_S` (= `CODE_TTL_S`, 60 s)
and is consumed by its first use (§2.3), success or not.

### 2.3 Fresh sign-in, then consent: an existing session can approve nothing

1. The pop-up signs in to `W` **with credentials** through its own in-page agent, which neither
   loads nor stores a resume credential. This is a new connection.
2. On that connection: `ExternalApps(Describe { attempt })`. The kernel consumes the attempt and
   accepts it only if **this connection's ConnectSuccess came after the attempt was created** and
   the attempt is unexpired. It then binds a consent ticket to this connection (CID and
   connection generation) and the signed-in member for `CONSENT_TTL_S` (300 s), and answers
   `Described {ticket, app, grants: [{grant, state}], workspace}` where state is
   `available | not_held | not_allowed`. Refusals: `attempt_unknown`, `attempt_expired`,
   `stale_session` (the connection predates the attempt), `use_not_permitted` (no
   `UseExternalApps`), `client_disabled`.
3. `ExternalApps(Authorize { ticket, grants })` on the **same connection**: `grants` is the subset
   the person left switched on. The kernel re-checks everything, computes
   `granted = chosen ∩ requested ∩ max_grants ∩ held-now`, upserts the member's grant record, mints
   a code and answers `Authorized {code, iss, state_echo: false}`. `Deny { ticket }` answers
   `Denied`. A ticket is single use. Any request carrying a ticket on another connection, or
   reaching the kernel through a path with no connection facts, is `stale_session`.
4. The pop-up answers the app: `web_message`, after the hello/ack handshake proved the opener's
   origin, posts `{type: "citadel-oauth-result", code, state, iss}` to that origin only; `query`
   navigates to `redirect_uri?code&state&iss`. Deny gives `error=access_denied` instead of `code`.

Handshake (web_message): the pop-up posts `{type: "citadel-oauth-hello", state}` to
`window.opener` with `targetOrigin = origin`; the library answers `{type: "citadel-oauth-ack",
state}`; the pop-up accepts only `event.origin === origin && event.source === window.opener`.
Without the ack the consent screen never shows.

Turnstile: when the workspace requires a human check for sign-in (opt-in per workspace, enforced
in-protocol), the pop-up renders the same widget as the main sign-in and passes its token with the
credentials; the kernel refuses a sign-in without one exactly as it refuses the main sign-in's.

Refusals before `Described` (`attempt_unknown`, `attempt_expired`, `stale_session`, …) stay in the
pop-up and are never posted: without a valid attempt there is no verified origin to post to. The
app learns of them only as the window closing; the library's `complete()` rejects with "window
closed".

The pop-up's agent dials `wss://W/`, the host that served it. That holds for every
`*.work.avarok.net` workspace; a custom domain whose WebSocket is served elsewhere is not supported
by this revision.

## 3. Token endpoint

`grant_type=authorization_code`: `code`, `code_verifier`, `client_id`, `dpop_pk` (required when
`renew` was granted, `formats.md` §4), `client_assertion` (confidential clients only).
Checks, in order, each its own reason: `invalid_request`, `unknown_client` / `client_disabled`,
`invalid_grant` (code unknown, used, expired, issued to another client, verifier mismatch — one
code, to tell an attacker nothing), `invalid_client` (assertion), `invalid_grant` (grant record
gone, member gone or banned, nothing effective). A code is burnt by its first redemption and by
`MAX_CODE_FAILURES` (5) failed ones.

`grant_type=refresh_token`: `refresh_token`, `client_id`, `dpop_proof` (`formats.md` §4). Needs
`renew` effective now. The old refresh token dies; reusing a rotated one kills the whole family
(audited `RefreshReuse`). Idle `REFRESH_IDLE_S` (30 d), absolute `REFRESH_MAX_S` (90 d).

Answer:
```json
{ "token_type": "Bearer", "access_token": "cwt_…", "expires_in": 600,
  "refresh_token": "cwr_…", "id_token": "<JWS>", "grants": ["profile","renew"],
  "iss": "W" }
```
`refresh_token` is present exactly when `renew` is effective. `grants` is the effective set, sorted.
A renewed ID token carries `nonce: ""` (there is no new authorize request); the library checks it
names the same `sub` as before instead. Every body here and below is typed once in
`citadel-identity::oauth` (`TokenResponse`, `UserinfoResponse`, `IntrospectResponse`,
`DiscoveryDocument`, `ErrorBody`, `PopupMessage`, `ReasonCode`): the kernel writes those types and the
library reads them.

## 4. Userinfo

`GET /.citadel/oauth/userinfo`, `Authorization: Bearer cwt_…`. The effective grants are recomputed
for this request (`formats.md` §1, the subset rule); the answer carries only their fields:
`{sub, iss, aud, grants, name?, preferred_username?, picture?, workspace?, citadel_idfp?,
members?, tree?}`, where `workspace = {name, canonical_domain, role}`, `members = [{preferred_username,
name}]` (as `ListMembers` shows them to this member) and `tree = [{id, parent_id, name}]` (as
`ListNodes` shows them to this member). Unknown, expired or revoked token: 401 `{error: "invalid_token"}`.

## 5. Revoke and introspect

`POST /.citadel/oauth/revoke {token, client_id}`: an access token dies; a refresh token kills its
grant's tokens (the grant record's `epoch` moves; every token carries the epoch it was issued in) and
its family, while the consent itself stands. Always 200 for a well-formed body (RFC 7009 §2.2).
`POST /.citadel/oauth/introspect {token, client_id, client_assertion}`: confidential clients only;
`{active: false}` or `{active: true, sub, aud, grants, exp, iss}`.

## 6. Discovery

`GET /.well-known/citadel-oauth` (and the alias) answers `{issuer, authorization_endpoint,
token_endpoint, userinfo_endpoint, revocation_endpoint, introspection_endpoint, grants_supported,
scopes_supported, response_modes_supported: ["web_message","query"],
code_challenge_methods_supported: ["SHA3-256"], id_token_signing_alg_values_supported:
["ML-DSA-65"], key_document: "https://W/.well-known/citadel"}`. No JWK and no classical algorithm.

## 7. Registration and the default app

- `ManageExternalApps` (Owner by derivation, Admin through `All`) gates `Register`, `Update`,
  `Disable`, `Delete`, `List`, `Audit` and `RevokeMemberGrant` (D11). The registering admin may
  cap an app only with grants whose required permissions they hold.
- `UseExternalApps` is needed at consent and at every use. Member seed has it; a stored role table
  of format 2 is read as format 3 with it added to every role but Guest (one migration).
- The default app `cwa_pq-oauth_default_app00` ("pq-oauth") is written into every workspace at
  boot when absent, from `citadel-workspace-types/src/external_apps_default.json`; an admin may
  disable it like any other, and the boot never writes it back once present.

## 8. Reason codes (closed)

`invalid_request, invalid_grant_id, unknown_client, client_disabled, origin_not_registered,
redirect_not_registered, unsupported_challenge_method, attempt_unknown, attempt_expired,
stale_session, use_not_permitted, invalid_grant, invalid_client, invalid_token, access_denied,
invalid_dpop_proof, rate_limited`.

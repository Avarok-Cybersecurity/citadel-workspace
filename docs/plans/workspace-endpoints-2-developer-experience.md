# Part 2: the developer experience

## 2.1 Part of an app, or a separate deployable? Part of an app.

**Recommendation: an endpoint is a component of a Citadel App release**, declared in the signed
manifest and implemented by the release's `citadel-app-abi-1` module. An app may have endpoints
and no UI surface at all, which covers the "separate deployable" case with the same artefact.

Why one artefact rather than two kinds:

- **One trust chain.** The author's signature covers the manifest, which carries every artefact's
  hash; the Registry Authority countersigns (owner decision relayed for this design). A second
  deployable kind would need a second signing, review and yank story.
- **One handler model.** An endpoint is `ihttp` opened to the internet. The same app can answer its
  members over P2P or relay (`ServeOn { relay, p2p }`, part 1.4) and the public over HTTPS, and
  share code between them.
- **One pipeline.** Encapsulation part 3.8's per-app workflow (verify, build, test, sign, publish)
  already does everything an endpoint release needs; the deploy step in 5.5 is added after it.
- **Cost:** a business that only wants an API still writes a manifest. The CLI generates one
  (2.5), so this is a template, not a burden.

The alternative, a free-standing "endpoint bundle" with its own format, was rejected: it would fork
the manifest, the signature domain and the registry for no capability the app form lacks.

## 2.2 The manifest block (format 2)

The manifest is `deny_unknown_fields` (`apps_manifest.rs:26-27`), so `endpoints` arrives with
format 2 (encapsulation part 3.1), never in format 1. Proposed shape:

```json
"endpoints": {
  "routes": [
    { "method": "GET",  "path": "/v1/quote/{symbol}", "auth": "api_key",  "price": "quote" },
    { "method": "POST", "path": "/v1/orders",         "auth": "customer", "price": "order" },
    { "method": "GET",  "path": "/v1/health",         "auth": "anonymous" },
    { "method": "GET",  "path": "/v1/team-report",    "auth": "member" }
  ],
  "prices": ["quote", "order"],
  "cors": { "origins": ["https://app.example.com"], "credentials": false },
  "egress": { "hosts": ["api.marketdata.example"] },
  "secrets": ["MARKETDATA_TOKEN"],
  "limits": { "cpu_ms": 50, "subrequests": 10, "request_bytes": 1048576, "response_bytes": 8388608 }
}
```

- **`routes`**: method + path pattern, the `ihttp` route rules (at most 64,
  `citadel-apps-and-coupons-design-r2.md:85`). Each route names exactly one `auth` mode (part 8.3);
  there is no default (PCND).
- **`prices`**: price **ids** only. Amounts and currencies are commercial settings a business
  changes without a code release, so they live in the workspace's endpoint settings (part 5.1), and
  a route whose price id has no configured price answers `503 price-not-configured`, never free.
- **`egress.hosts`**: the `net.server` allowlist semantics, decided by `citadel-app-net-policy`
  (part 1.4). Empty means no network.
- **`secrets`**: names only. Values are set per deployment by a workspace admin and never appear
  in the manifest, the registry or logs (part 3.6).
- **`limits`**: requested ceilings; the platform clamps them to the tier's maxima (part 3.5).
- **Consent**: a new capability `endpoints.public` with risk `high`, and the install-time grant
  `AppInstallAllowPublicEndpoints` (Owner/Admin only), following R2's capability table
  (`citadel-apps-and-coupons-design-r2.md:64-68`). Growing routes, egress hosts or auth modes in an
  update puts the install in `NeedsConsent`, as a new capability does today (encapsulation 3.2).

### The public face: a `site` block

The owner's D1 makes `stealth.work.avarok.net` the company's forward-facing site, managed from the
SDK, and D13 makes the SDK the only way to author it (part 9). So the same manifest may also carry
pages, as SDK output only:

```json
"site": {
  "root": "site/",
  "runtime": "1.0",
  "files": [{ "path": "index.page", "sha256": "…", "bytes": 5120, "type": "application/x-citadel-page+cbor" }],
  "modules": [{ "path": "pricing.wasm", "sha256": "…", "abi": "citadel-page-abi-1" }],
  "not_found": "404.page"
}
```

- Every file is hashed in the signed manifest (format 2 `resources`, encapsulation 3.1), so a page
  is as signed as a handler. Requests that match no endpoint route are served from `site`.
- A page is a signed view-tree document rendered by Avarok's runtime; interactivity is an
  optional page wasm module with allowlisted imports. HTML, JS, CSS and SVG files are refused by
  the pipeline (part 9.8).
- `frame_ancestors` is gone: no page may be framed (part 9.4).

## 2.3 The SDK: `endpoints::serve`

A new module in `citadel-app-sdk`, beside `ihttp`, behind a new ABI minor (minors are additive,
encapsulation 3.3 rule 2). The request and response types are `ihttp`'s; only the caller differs.

```rust
use citadel_app_sdk::{endpoints, endpoints::{PublicCaller, Request}, ihttp::ResponseWriter, secrets, net};

#[citadel_app_sdk::main]
fn init(app: &mut Quotes) {
    endpoints::serve(|app: &mut Quotes, req: Request<PublicCaller>, out: ResponseWriter| {
        match (req.method, req.route.as_str()) {
            (Get, "/v1/quote/{symbol}") => {
                let symbol = req.param("symbol");
                let token = secrets::get("MARKETDATA_TOKEN");          // Refused::Ungranted if undeclared
                net::server_fetch(quote_url(symbol), token)             // egress allowlist enforced
                    .then(move |res| out.respond(200, json_headers(), &res.body));
            }
            (Get, "/v1/team-report") => {
                let PublicCaller::Member { username, .. } = req.caller else { unreachable!() };
                out.respond(200, json_headers(), &app.report_for(&username));
            }
            _ => out.respond(404, Headers::new(), b""),
        }
    });
}
```

- **The routes come from the manifest**, not from code: `serve` takes only the handler, and the
  platform delivers only requests that matched a declared route whose auth succeeded. A handler can
  therefore not widen its own surface.
- **`PublicCaller`**, filled by the platform after authentication (part 8.3):
  `Anonymous { ip_hash }`, `ApiKey { key_id, label }`,
  `Member { username, cid, workspace }`, `Customer { customer_id, entitlement }`. It is a new type
  rather than new `Via` values on `ihttp::Caller`, because `Caller`'s `username` and `cid` are
  required fields (`citadel-internal-service/citadel-app-sdk-types/src/calls/ihttp.rs:57-63`) that a public caller does not have.
- **Metering hook**: `out.meter(units: u32)` lets a handler charge more than one unit for one call
  (for example per row returned); without it a matched, 2xx-answered call is one unit. Units are
  counted by the dispatcher from the handler's declaration, never trusted for more than a per-route
  ceiling (part 5.1).
- **Storage**: the existing `storage::*` API, backed per deployment (part 3.6). `storage.user`
  has no meaning for a public caller and is `Refused::Unavailable` in endpoint context.
- **TypeScript and other languages**: any language that compiles to a `citadel-app-abi-1` module
  works; the first supported SDK is Rust, as for apps today.

## 2.4 Local development

`citadel endpoints dev` (a new subcommand of the app CLI) builds the module, loads it into the
wasmi ABI host the fixtures harness already implements (`apps/sdk-fixtures/harness/Cargo.toml:2`),
and serves the declared routes on `http://127.0.0.1:<port>` with a fake platform: an auth stub that
lets the developer pick a `PublicCaller` per request, an egress stub that applies the real
`citadel-app-net-policy` decisions, and secrets from a local file. No Cloudflare, no Stripe. The
same harness runs the release workflow's contract tests (encapsulation 3.8 step 4).

## 2.5 Deploying

```text
$ citadel app new quotes --template endpoint      # manifest with an endpoints block, a handler
$ citadel endpoints dev                            # local, as above
$ citadel app release v0.1.0                       # build, hash, author-sign (encapsulation 3.8)
$ citadel endpoints deploy quotes@0.1.0 --workspace stealth
```

`deploy` uploads the author-signed release to the Registry; the Registry Authority runs its checks
and countersigns (part 5.2); a workspace Owner/Admin grants `AppInstallAllowPublicEndpoints`, sets
secrets and prices in the workspace's Endpoints page; and the platform deploys it (part 5.5). The
command prints the endpoint's URL, for example `https://stealth.work.avarok.net/v1/quote/AAPL`.

What the person sees in the workspace UI: an **Endpoints** page in workspace settings listing each
deployed endpoint, its URL, version, status (live, paused, suspended by Avarok), request and error
counts, revenue (from Stripe, part 5.1), and the kill switch.

## 2.6 What an SDK user cannot do

- Run JavaScript anywhere, server or browser (D13), upload a container image, or publish any file
  the manifest does not hash or that is not SDK output (part 9.8).
- Render a password or other credential input, or sign anyone in except through `id.avarok.net`
  (part 9.5, 9.6).
- Bind a Cloudflare resource, open a TCP socket, or reach a host not in `egress.hosts`.
- Set a cookie, read one, or use the host origin's storage or service workers: every document on
  the tenant host has an opaque origin, and `Set-Cookie` is stripped (part 4). The dispatcher's
  visitor sessions replace them (part 4.4).
- Learn a member's keys, sessions, DMs, files or documents (part 5.4).
- Serve the reserved paths (`/.well-known/*`, `/.citadel/*`, `/api/*`, `/sign-in/*`, WebSocket
  upgrades), or any response header outside the firewall's allowlist (part 4.3).

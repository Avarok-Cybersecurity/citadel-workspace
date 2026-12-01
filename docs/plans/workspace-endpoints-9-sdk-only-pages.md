# Part 9: SDK-only pages (owner decision D13)

The owner decided D13 on 2026-12-01: **no raw customer JavaScript, ever.** This part says what
that means for each piece of the public face. The five layers of parts 4 and 7 stay, now as the
**second** layer: they still hold if the first one is broken.

## 9.1 The decision, rule by rule

| Rule | What it means in this design |
|---|---|
| Pages are rendered only by Avarok's signed runtime | a release carries no HTML, JS or CSS. It carries **page documents** (a declarative view tree in CBOR) and assets. The only script in any tenant-host document is the runtime (9.2) |
| Customer logic runs as wasm with capability-scoped, allowlisted imports | server side, as today: the endpoint handler (part 2.3). In the browser: an optional `citadel-page-abi-1` module, whose only imports are the runtime's (9.3) |
| CSP admits only the runtime | `script-src` names the runtime's exact path and hash; no `'unsafe-inline'` or `'unsafe-eval'`, and no nonce a page could reuse (9.4) |
| No password or credential input primitive | the view tree has no input type, autocomplete token or element for a secret, and the runtime refuses to render one (9.5) |
| Visitors sign in only through Avarok's hosted flow on `id.avarok.net` | the popup flow of 7.1.1. The ROR path is not used on a tenant page, because no tenant host is listed (9.6) |
| Every page shows "belongs to <workspace>" and an abuse-report control | drawn by the runtime outside the customer's tree, where nothing can cover or remove it (9.7) |
| The pipeline validates and signs bundles; anything that is not SDK output is refused | validated at build, at Registry Authority review, and again by the dispatcher before serving (9.8) |

## 9.2 The page runtime

- **What it is**: one JavaScript file plus one stylesheet. Avarok builds them reproducibly from
  this repository; they are versioned and served by the dispatcher at
  `/.citadel/runtime/<version>/runtime.js` and `.css`, a reserved path (part 4.3).
- **How a request is served**: the dispatcher answers a page request with a fixed HTML shell that
  it writes itself. The shell holds the banner (9.7), a `<script>` tag for the runtime with an SRI
  `integrity` attribute, and the page token (4.4.2). The runtime fetches the signed page document
  and renders it with DOM APIs (`createElement`, `textContent`, an attribute allowlist).
- **What it never renders**: `innerHTML`, `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`
  with an action, `<base>`, `<meta http-equiv>`, `on*` attributes, `style` attributes, or a URL
  whose scheme is not `https:`, `mailto:` or a same-host path.
- **Styling** comes only from the runtime's design tokens and layout primitives, chosen by name
  in the view tree. A customer cannot express `position: fixed`, a `z-index` or arbitrary CSS, so
  nothing can be laid over the banner.
- **What it calls**: never `navigator.credentials`, `window.open` (except the sign-in popup of
  9.6), `document.cookie`, any storage, or `WebSocket`. A unit test greps the built bundle for these
  names, and the runtime's own tests pin the list (gate G-RUNTIME, 9.10).

## 9.3 Customer wasm in the browser (`citadel-page-abi-1`)

A page may name one wasm module for interactivity: form validation, filters, a calculator. The
runtime instantiates it with an import object that it builds itself. A module that imports
anything else fails to instantiate, and the pipeline refuses it before that (9.8).

| Import | What it does | What it cannot do |
|---|---|---|
| `view.patch(ptr, len)` | replaces a subtree of the customer's own view tree, in the same CBOR format, under the same rules as 9.2 | touch the banner, the shell, or the DOM directly |
| `events.subscribe(node, kind)` | delivers `click`, `input`, `change` and `submit` on its own nodes | read keystrokes outside its own inputs |
| `call.endpoint(route, body)` | `fetch` to one of the release's own declared endpoint routes, same host, with the page token | name a host, a URL, a header, or `credentials` |
| `timer.after(ms)` | one-shot timer, minimum 50 ms | busy-loop past its budget (below) |
| `visit.get/set(key, value)` | per-visit data held by the dispatcher (4.4.2) | reach another deployment's or another visit's data |
| `log.write(level, text)` | goes to the business's own logs | reach the console of a member's UI |

- **CPU budget**: the pipeline instruments each module with a fuel counter (an import the runtime
  provides) and the runtime stops a handler that exceeds its per-event budget. This bounds
  visitor-side abuse such as mining; it does not remove it.
- **CSP**: wasm needs `'wasm-unsafe-eval'` in `script-src`, which permits WebAssembly compilation
  and nothing else (https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src).
  A page with no module gets a policy without it.

## 9.4 The policy every page gets

```
Content-Security-Policy: sandbox allow-scripts allow-popups allow-popups-to-escape-sandbox;
  default-src 'none';
  script-src https://<host>/.citadel/runtime/<version>/runtime.js ['wasm-unsafe-eval'];
  style-src https://<host>/.citadel/runtime/<version>/runtime.css;
  img-src https://<host>/assets/ ; font-src https://<host>/.citadel/runtime/<version>/fonts/ ;
  connect-src https://<host>/ ; form-action 'none'; base-uri 'none'; frame-ancestors 'none'
```

- **Exact paths, not `'self'`**: a host-source whose path does not end in `/` matches that one
  file (https://w3c.github.io/webappsec-csp/#match-paths). The design does not depend on how each
  engine resolves `'self'` inside a sandboxed, opaque document.
- **Hash as well as path**: the shell's `integrity` attribute pins the runtime's SHA-384. Hash
  sources can also match external scripts by their `integrity` (MDN, above), but this design does
  not rely on that in every engine, so the path is what admits the script and SRI is what
  verifies it.
- **`allow-popups-to-escape-sandbox`** is needed only so the sign-in popup on `id.avarok.net` is
  not itself opaque (an opaque popup could not run WebAuthn, 4.4.1). Only the runtime can open a
  popup, and only to that URL (9.6). A page with no sign-in route gets `allow-popups` dropped
  entirely.
- **The layer-1 properties still hold**: no `allow-same-origin`, so the page has an opaque origin
  with no cookies, storage, service worker or WebAuthn, even if the runtime had a bug.
  Permissions-Policy, the header allowlist, the reserved paths and the egress Worker are unchanged
  (parts 3.6 and 4.3).

## 9.5 No credential input primitive

- **The view tree's input kinds** are `text`, `email`, `number`, `date`, `select`, `checkbox`,
  `radio` and `textarea`. There is no `password`. `autocomplete` takes only `name`, `email`, `tel`,
  `street-address`, `postal-code` and `country`, never `current-password`, `new-password`,
  `one-time-code` or `webauthn`.
- **The runtime refuses** any node outside this set, and renders an error card in its place. The
  pipeline refuses such a node before release (9.8).
- **What this does not stop**: a `text` field labelled "Enter your Citadel password". Passwords
  typed into an ordinary field are still phishable. Two things make that worse than useless to an
  attacker:
  - the banner names the workspace on every page;
  - the look-alike review flags labels and copy about passwords, sign-in or Citadel (G-LOOKALIKE).

  This remains a **mitigation, not a construction** (9.9).

## 9.6 Visitor sign-in: only through `id.avarok.net`

A visitor never signs in on a tenant host. The SDK's only sign-in primitive is the route kind
`auth: "sign-in"`. The runtime turns it into a button that opens a popup on
`https://id.avarok.net/sign-in?for=<host>&visit=<nonce>`.

1. The popup is a top-level document on `id.avarok.net`, outside every tenant's RP ID scope. It
   runs the hosted flow there: password plus factors, security key under RP `id.avarok.net`
   natively, or a magic link for customers without a Citadel account.
2. **It does not reply by `postMessage`.** The opener's origin is opaque, and `postMessage` cannot
   address an opaque origin except with `"*"`, which any opener would receive
   (https://html.spec.whatwg.org/multipage/web-messaging.html). Instead, the popup navigates itself
   to `https://<host>/.citadel/auth/callback?code=<one-time>`, a reserved path. There the dispatcher
   redeems the code server to server with `id.avarok.net`, checks that the code's `for` and
   `visit` match its own host and visit, and binds the identity to the visit.
3. The popup closes, and the runtime learns of the sign-in from its own `/.citadel/session`
   endpoint, read with the page token.

The member UI on `work.avarok.net` keeps the flow of 7.1.1 (ROR in place, popup by `postMessage`
where ROR is missing). The two differ only because the UI has a real origin and a tenant page does
not. `/.well-known/webauthn` still lists only `https://work.avarok.net`.

## 9.7 The banner and the abuse control

- **What it is**: a strip at the top of every page, rendered by the dispatcher's shell rather than
  by the runtime's view of the customer tree. It shows "This page belongs to <workspace display
  name>, on Citadel" and a "Report abuse" link to `/.citadel/report?d=<deployment>&p=<path>`
  (part 5.3).
- **Why it cannot be hidden**: the customer's tree is mounted in a separate container below it.
  The customer cannot write CSS, cannot reach the DOM, and cannot use positioning that overlaps
  it (9.2).
- **The workspace name** is the registry's display name, which changes only through admin action
  and is reviewed for look-alikes of "Citadel" or "Avarok".
- **Size**: at 390 px wide the strip is one line, and the report control is a 44 px tap target.

## 9.8 The pipeline: SDK output or nothing

- **Build**: `citadel endpoints build` writes the bundle: page documents, assets and wasm modules.
  `deploy` refuses a bundle the build did not produce.
- **Validation**, done identically by `deploy` locally and by the Registry Authority before it
  countersigns:
  - each page document parses against the view-tree schema of the runtime version it names;
  - assets are raster images and fonts only, checked by magic bytes as well as by extension;
    HTML, JS, CSS, SVG and XML are refused;
  - each wasm module's import section is a subset of `citadel-page-abi-1` or `citadel-app-abi-1`
    for its role, and carries the fuel counter;
  - every input node passes 9.5.
- **Signing**: the author signs and the Registry Authority countersigns. Both sign over the
  manifest that hashes every file (part 2.2).
- **Serving**: the dispatcher serves a file only if the live, countersigned manifest names it and
  its bytes hash to the named value. It re-checks the content type at serve time. Anything else is
  `404`, never served "as is".

## 9.9 Threats now prevented by construction vs only mitigated

**Prevented by construction** means no customer-authored artefact can express the attack. It is
refused at the pipeline and again at serving, whatever the second layer does. **Mitigated** means
the attack can still be expressed and is reduced by review, takedown or a second layer.

The full table, with the second layer, is 7.3. In short:

- **Prevented by construction:**
  - customer code calling WebAuthn, cookies, storage, service workers, `WebSocket` or `window.open`;
  - framing the UI or another tenant;
  - fetching another origin with credentials;
  - covering the banner;
  - serving a file the pipeline did not sign;
  - a password-type field.
- **Mitigated only:**
  - phishing for a password in a plain text field;
  - shared domain reputation;
  - mining in visitors' browsers (bounded by fuel);
  - bugs in Avarok's own runtime, dispatcher or firewall. These are covered by tests, the probe,
    and the opaque-origin sandbox.

## 9.10 New gates

| Gate | The test | Negative control |
|---|---|---|
| G-RUNTIME | unit: the built runtime contains no call to `navigator.credentials`, `document.cookie`, `localStorage`, `indexedDB`, `serviceWorker`, `WebSocket`, `innerHTML` or `eval`, and calls `window.open` only with the sign-in URL; a fuzzed view-tree corpus renders no element or attribute outside the allowlist | add an `innerHTML` call: fails |
| G-PIPELINE | unit: a bundle with an HTML, JS, CSS or SVG file, a wasm module importing an unlisted function, or a `password` input is refused, identically by `deploy` and by the RA's validator | let `.js` through: fails |
| G-SERVE-SIGNED | unit: the dispatcher answers `404` for a path whose bytes are not in the countersigned manifest | serve by path alone: fails |
| G-BANNER | browser, three engines: on every page the banner is visible, unobscured (an `elementFromPoint` check at its centre) and has a working report link, at 390 px and 1280 px | mount the customer tree above it: fails |
| G-VISITOR-SIGNIN | browser: the popup flow signs a visitor in, binding the identity to the visit; a callback whose `for` or `visit` does not match is refused | skip the `visit` check: fails |

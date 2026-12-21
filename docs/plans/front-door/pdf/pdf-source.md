# The front door, the wall, and Cloudflare transports

Design summary for owner review, 2026-12-21. Nothing here is built. The full designs are
`FRONT-DOOR.md`, `CLOUDFLARE-TRANSPORTS.md` and `CLOUDFLARE-FEATURES.md` in `docs/plans/front-door/`.

## 1. The wall

A workspace's members, nodes, agents, server and Citadel Apps sit behind a wall. Exactly two ports face the WAN:

- the **pq-oauth door** authenticates outsiders and issues short-lived, key-bound credentials;
- the **I/O door** accepts one authenticated, authorised call at a time and passes it, sealed,
  through the wall to a Citadel App on an authorised member's node, like a syscall.

Nothing else from the WAN reaches the network. Deploys come only from inside, from a member who
holds `deploy-front-door`.

<!-- include-pre: ../WALL.txt -->

## 2. The design in brief

- **Builds on agreed work.** The workspace-endpoints design supplies the runtime (Workers for
  Platforms, the signed manifest, SDK-only pages, its security gates). The frozen pq-oauth contract
  supplies the authentication flow: PKCE with SHA3-256, ML-DSA-65 ID tokens, PQ-DPoP, and client
  assertions.
- **The whitelist starts empty.** Its principals are Citadel identities, whole partner workspaces,
  door-local visitors (optional), service clients (headless), and anonymous read-only access (off by
  default).
- **Effective scope** is `consented ∩ whitelist entry ∩ manifest scope`, recomputed on **every**
  call. Removing someone from the whitelist takes effect on their next request.
- **Each I/O door call is checked in order:** path, size and schema; token hash; PQ-DPoP proof
  (ML-DSA-65); whitelist; scope; rate limits; idempotency. Only then does app code run.
  - Answers are ML-DSA-signed, so outsiders get post-quantum authenticity even though edge
    certificates are classical.
  - Access tokens are DPoP-bound, not bearer.
- **Citadel Apps never touch the front door.** The front side serves the site and runs the two
  doors, and nothing else.
  - An authorised call crosses the wall inward, sealed to an ML-KEM-1024 key.
  - The workspace server re-checks the scope and the binding, logs the call, and routes it to an
    online node whose owner bound a Citadel App to that operation.
  - The app sees an internal request in its unchanged sandbox. With no node online, the operation
    refuses (503) or queues (202), as chosen per operation.
  - The answer returns sealed and signed, and the door signs it again for the outside.
  - A binding is proposed by a `deploy-front-door` holder and accepted by the node's owner, who
    holds the app-install and door-serve grants.
- **Every site is a PWA.** Avarok generates the manifest and one signed service worker from the
  wizard. That worker never handles `/.citadel/*` or `/.well-known/*`. Customer content stays
  SDK-only.
- **Deploy targets:**
  - the workspace address (the default);
  - another server, reached through an existing workspace connection, once a dry-run probe passes;
  - Vercel, shown greyed out with "Coming soon!" on hover, focus and tap.

## 3. MoQ and the Realtime SFU: verdict

<!-- include-table: ../CLOUDFLARE-TRANSPORTS.md | Use case -->

**End-to-end encryption is non-negotiable and holds:**
- Every fan-out object is SFrame ciphertext (RFC 9605, AES-256-GCM). It is keyed per sender and per
  epoch from our ML-KEM-1024 TreeKEM group.
- Keys rotate on every join and every leave.
- Frames are signed with ML-DSA-65 roughly once a second, so senders can be authenticated.
- The relay learns IP addresses, timing, sizes and how many subscribers there are. It never learns
  content.
- Calls and streams use the same transport interface, `FanoutLink` in Rust and `FanoutLeg` in
  TypeScript. It accepts only a `SealedObject`, and selection uses the existing `PathSelector` with
  make-before-break and a hot standby.

## 4. Cloudflare products

<!-- include-table: ../CLOUDFLARE-FEATURES.md | Product -->

<!-- include-section: ../CLOUDFLARE-FEATURES.md | ## Recommended first three, now -->

<!-- include-section: ../CLOUDFLARE-FEATURES.md | ## Recommended first three, front door -->

<!-- include-section: ../FRONT-DOOR.md | ## 9. Open questions for the owner -->

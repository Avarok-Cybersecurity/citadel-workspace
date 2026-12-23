# Moving the SDK's rustls provider from ring to aws-lc-rs

Owner decision 2026-12-22: move every rustls crypto provider from `ring` to `aws-lc-rs`. rustls
0.23.48 deprecates ring's provider ("no support for post-quantum algorithms",
rustls 0.23.49's `crypto::ring`, mod.rs:32). The owner's rule is post-quantum-only crypto: ML-KEM
and ML-DSA, and no new ECDSA or Ed25519. **Status: decided (§5), being built on `feat/aws-lc-rs`.**
Read from origin/master 92d22b305. The wtransport fork's rev 4370351 reaches master with the
0.15.36 release (#532 merged into its branch); the fork change below sits on top of it.

## 1. Where TLS is used today

The work is half done already. The shipped agent (`citadel-workspace-internal-service`, built by
`release-agent.yml:193`) has used aws-lc-rs since 0.15.31: `agent_tls.rs:27-45` installs it as
the process default, offering X25519MLKEM768 first, and uses an ML-KEM-only config for the
control plane. wt-edge is on aws-lc-rs too (`deploy/wt-edge/Cargo.toml:18-19`,
`src/tls.rs:79`, `src/upstream.rs:97`). What still runs on ring is the SDK, the agent
workspace's own crates, and the native workspace server.

| Workspace (lock) | ring TLS enabled by | aws-lc-rs today |
|---|---|---|
| SDK `citadel-protocol/` | `Cargo.toml:211` wtransport `["ring"]`; `citadel_wire/Cargo.toml:27` `quinn/default` (= `rustls-ring`); `:55` quinn `["rustls"]` (= ring); `:61` rcgen `"ring"`; `firebase-rtdb/Cargo.toml:19-21` reqwest `rustls-tls` (= `__rustls-ring`); dev only: `citadel_sdk/Cargo.toml:107` rcgen ring, `:111` ureq `rustls` | none |
| Agent `citadel-internal-service/` | connector `Cargo.toml:52` tokio-rustls `["ring"]`, `:59` wtransport `["ring"]`; service `Cargo.toml:123` reqwest `rustls-tls-webpki-roots`, `:135`/`:188` wtransport `["ring"]`; the SDK's features above | in the lock only through sigstore (aws-lc-rs 1.18.1, aws-lc-sys 0.45.0); rustls's own provider is ring |
| Root (shipped agent + server) | `citadel-workspace-server-kernel/Cargo.toml:88` reqwest, `:91` rustls `["ring"]` with `src/tls_provider.rs:11-16` installing ring; `citadel-workspace-internal-service/Cargo.toml:72` wtransport `["ring"]` | `citadel-workspace-internal-service/Cargo.toml:61` rustls `aws_lc_rs`, `:63` reqwest no-provider |
| `deploy/tenant-worker/` | native only, through the server kernel and SDK (storage-compat tests) | none |
| `deploy/wt-edge/` | dev-dependencies only (quinn-proto ← quinn ← wtransport) | `Cargo.toml:18-19,28` |
| `citadel-protocol/fuzz/` | the SDK's features above (`fuzz/Cargo.toml:13`) | none |
| `docker/workspace-server/` (server image) | `citadel-workspace-server-kernel.Cargo.docker.toml:95,98` | `citadel-workspace-internal-service.Cargo.docker.toml:72-74` |

`cargo tree -e features -i rustls` confirms `rustls feature "ring"` in every workspace except
wt-edge. In the root workspace, rustls has both providers compiled at once. That is why both
binaries have to install a provider explicitly: in the server, a `builder()` panicked once
(`tls_provider.rs:4-9`).

Code that chooses a provider implicitly, and so silently stays on ring today:
- **wtransport fork** the fork's `tls.rs:607-620`: `default_crypto_provider()` returns ring
  whenever `ring` is compiled, *even if aws-lc-rs is compiled and installed*. The SDK's native
  WebTransport server (`native_webtransport.rs:138`) and pinned dial (`native_wt_connect.rs:133-135`)
  go through it, so the agent's pinned WebTransport links offer no ML-KEM today.
- `citadel_wire/src/standard/quic_certs.rs:7,97` and `tls.rs:153` call `builder()` and
  `builder_with_protocol_versions`, which use the process default.
- `quic_identity.rs:96-104` (P2P QUIC) uses the installed default and falls back to ring.
- Tests/examples naming `crypto::ring`: `browser_tests.rs:83`, `legacy_wss_bridge_tests.rs:145`,
  `listener_tests.rs:214`, `wt_test_agent.rs:51`, `e2e_agent.rs:67`, `tls_test_support.rs:38`.

ring stays in the lock regardless: `stun` uses it for HMAC, not as a TLS provider (Q5).

## 2. What aws-lc-rs gives

**Key-exchange groups** (rustls 0.23.46, `crypto::aws_lc_rs`, mod.rs:245-262):
- X25519MLKEM768 and SECP256R1MLKEM768 (hybrid).
- **MLKEM768 and MLKEM1024 (pure)**.
- X25519, SECP256R1 and SECP384R1.

The default list puts X25519MLKEM768 first only with the `prefer-post-quantum` feature. That
feature is in rustls's defaults, but every manifest here sets `default-features = false`.
Without it the hybrid comes *last*. Pure ML-KEM is never in the defaults.

**Restricting the groups:** yes, with `CryptoProvider { kx_groups: vec![...] }`, as
`agent_tls.rs:40-45` does for the control plane; a peer offering none gets `handshake_failure`
(`agent_tls_tests.rs:44`).

**Signatures:** the aws-lc-rs provider signs and verifies ML-DSA-44/65/87 (`mod.rs:180-182,235-237`,
`sign.rs:415`). rcgen 0.14.7 issues ML-DSA certificates only behind `aws_lc_rs_unstable`, and not
under `fips` (rcgen's `key_pair.rs:4,43`).

**Peers:** Chromium 131+ offers X25519MLKEM768 by default, on TCP and QUIC. Firefox offers it on
TLS over TCP; its HTTP/3 default and Safari 26 need checking on Radar before any restriction. No
browser offers pure ML-KEM. Cloudflare's edge negotiates X25519MLKEM768 inbound, QUIC included, and prefers PQ hybrids
  toward origins ([PQC in Cloudflare products](https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/),
  [origin key exchange](https://blog.cloudflare.com/automatic-key-exchange-for-origins/)). Pure
  ML-KEM to the edge is undocumented.
- Windows' Schannel (the Windows agent's curl smoke) offers only the NIST curves
  (`agent_tls.rs:24-26`).

**How the PQ-only rule applies at the TLS layer.** Citadel's own ML-KEM/ML-DSA session runs
inside every C2S and P2P link, so TLS there is a second, outer layer. TLS is the *only* layer on the control plane and the tenant WebSocket (both Cloudflare), on
wt-edge's upstream, and on browser↔agent loopback, where the traffic never leaves the machine.

Recommended rule: every link leaving the machine offers ML-KEM first; links where both ends are
ours are restricted to ML-KEM (phase B) once every end in the field has it; loopback keeps a
classical fallback, because browsers without ML-KEM still exist (Q2).

**Certificate signatures in use (all existing, none new):** Let's Encrypt ECDSA P-384 leaves with ecdsa-with-SHA384 chains: `local.avarok.net` (agent tls/)
  and wt-edge (`deploy/turn/wt-certs/turn{1,2}.crt.pem`); rcgen's default ECDSA P-256 for self-signed SDK certs (`quic_transport.rs:115`) and P2P QUIC
  identities (`quic_identity.rs:12-14`); the WebTransport cert-hash certificates (`connector …/certs/mod.rs:57`, wtransport
  `tls.rs:1220`). These *must* be ECDSA P-256: the WebTransport spec allows only that for
  `serverCertificateHashes` (wtransport `config.rs:938`).

Public CAs and browsers do not do ML-DSA, so ECDSA stays where a browser or a CA is involved. Only
Citadel↔Citadel self-signed certificates could become ML-DSA (Q4).

## 3. Build impact

**C toolchain and CMake.** aws-lc-sys 0.45 builds with the `cc` crate and needs no CMake. CMake is
needed only for FIPS, a sanitizer build, `AWS_LC_SYS_CMAKE_BUILDER`, or targets that need bindgen
(aws-lc-sys 0.45.0's builder `main.rs:778-811`). We have no sanitizer jobs. The fuzz workflow uses
AFL (`citadel-protocol/.github/workflows/fuzz.yml`), which is not `-Zsanitizer`, but check the fuzz
build. The SDK already needs a C compiler for openssl and str0m, so the toolchain requirement is
not new.

**Already proven in the shipped agent:** every leg of `release-agent.yml:147-170` builds
aws-lc-sys: macOS arm64; macOS x86_64 cross-compiled on Apple Silicon (`build-agent` action:27,
`scripts/lib/macos-deployment-target.mjs:9`); Linux musl with `musl-tools` (`build-agent`:63-73);
Windows MSVC with prebuilt NASM and path remapping (`scripts/lib/remap-paths.mjs:73-107`,
`build-agent-windows.ps1:15`).

**Docker:** the server image already compiles aws-lc-sys (via its internal-service member), and
its builder installs cmake and clang (`docker/workspace-server/Dockerfile:39`). The
internal-service image does too (sigstore).

**New compile sites:** the SDK CI matrix (`citadel-protocol.yml:217,395-415`: ubuntu, macos,
windows), tenant-worker storage-compat (native) and fuzz.

Expect one or two minutes on a cold cache per job, and nothing once warm. Binary size grows only
in the server (the agent already links aws-lc).

**wasm32-unknown-unknown:** confirmed provider-free. `cargo tree --target wasm32-unknown-unknown -i ring` and `-i aws-lc-sys` print nothing, both for
  the tenant worker (server-wasm, proof-client) and for `citadel-internal-service-wasm-{agent,client}`.
  rustls does reach wasm (`citadel_wire/Cargo.toml:50`) with no provider feature. Every provider-bearing dependency (quinn, rcgen, tokio-rustls, the server kernel's rustls) sits
  in `cfg(not(target_family = "wasm"))` sections (`citadel_wire/Cargo.toml:52-62`,
  `citadel-workspace-server-kernel/Cargo.toml:80-91`). The plan keeps it that way: the aws-lc features go only in those sections, and a guard (5.4)
  fails if `aws-lc-sys` or `ring` ever appears in a wasm32 tree.

## 4. FIPS

Decided: no FIPS. (aws-lc-fips-sys needs CMake and Go on every runner, drops X25519 and rcgen's
ML-DSA; the fork, quinn, rustls and rcgen features exist if that ever changes.)

## 5. Decisions (owner, 2026-12-22) and the plan

| Q | Answer |
|---|---|
| Q1 | Pure ML-KEM (MLKEM768/1024) where both ends are ours; hybrid X25519MLKEM768 only where a browser or Cloudflare is the peer. |
| Q2 | Browser↔agent loopback: hybrid ML-KEM, no classical fallback; a refused browser is told to update. |
| Q3 | Enforced in this same release, behind the protocol version (coordinator default). |
| Q4 | ML-DSA-65 for P2P and self-signed certificates, gated on the protocol version (the oldest admitted becomes 0.12.18, §5.1); WebTransport cert-hash certificates stay ECDSA P-256 (spec). |
| Q5 | ring removed entirely, the STUN HMAC included; the guard forbids ring in every build. |
| Q6 | WebRTC DTLS out of scope (browser-controlled). Q7: no FIPS. |

Phase A and phase B ship together, in **the next agent release after 0.15.36**.

### 5.1 Groups per link: one SSOT, `citadel_wire::pq_tls`

rustls's server takes the first group in the *client's* list that it supports
(its server `hs.rs`, lines 645-652), so the client's order decides and a listener's list only admits.

| Link | Offers / admits | Certificate |
|---|---|---|
| Any SDK client dialling out (C2S TLS, QUIC, WT, wss) | `[MLKEM768, X25519MLKEM768]`: pure with our servers; Cloudflare answers HelloRetryRequest → hybrid | as today (CA or pinned) |
| Native server's TLS and QUIC listeners (only our clients) | `[MLKEM768, MLKEM1024]` | self-signed ML-DSA-65, or the operator's |
| Native server's WebTransport/wss listeners, web edge, wt-edge (browsers too) | `[MLKEM768, MLKEM1024, X25519MLKEM768]` | the operator's CA certificate |
| P2P QUIC | `[MLKEM768]` both ends | fresh ML-DSA-65 per attempt |
| Agent loopback (wss bridge, WebTransport) | `[X25519MLKEM768]` | Let's Encrypt / cert-hash ECDSA |
| Agent → control plane | `[X25519MLKEM768]` (unchanged) | web PKI |

All of these are TLS 1.3 only. Third-party HTTPS (the updater's GitHub and sigstore reads,
Turnstile's siteverify, the external-IP lookup) offers X25519MLKEM768 first with a classical
fallback, through `pq_tls::third_party_client()`: those peers are neither ours nor Cloudflare
(Q8). No link of ours ever uses that list.

The gate is the version gate itself: PATCH 17 → 18 and `OLDEST_PEER_PROTOCOL_VERSION` 0.12.10 →
0.12.18. A node before 0.12.18 runs ring, whose only groups are X25519, P-256 and P-384
(ring's `kx.rs` in rustls): it has no post-quantum group at all, so no row above can serve it and a
per-peer "older suite" would be classical. Every node it meets refuses it: by name where the
version exchange comes first (P2P's signed key exchange, plain-TCP C2S preconnect), by the TLS
handshake where TLS does. Testers always upgrade.

### 5.2 Changes

- **wtransport fork** (branch off 4370351; joins `avarok/citadel-wtransport-0.7.2` once 0.15.36 is
  on master): `default_crypto_provider()` uses the installed process default, else aws-lc-rs,
  else ring; default features `["self-signed", "aws-lc-rs"]`.
- **SDK:** `pq_tls` (groups, providers, the ML-DSA self-signed certificate); every builder in
  `quic_certs.rs`, `tls.rs`, `quic_transport.rs`, `quic_identity.rs`, `native_webtransport.rs`,
  `native_wt_connect.rs` takes its provider from it; the insecure verifier's schemes come from the
  provider; quinn `rustls-aws-lc-rs`, rcgen `aws_lc_rs_unstable`, reqwest/ureq no-provider; the
  wtransport and rustls features as in §1.
- **STUN:** `citadel-protocol/vendor/stun` is stun 0.5.1 (MIT/Apache-2.0) with its one ring use,
  MESSAGE-INTEGRITY's HMAC-SHA1, on aws-lc-rs; `[patch.crates-io]` in every workspace.
- **Agent, root, server kernel, docker tomls:** the features in §1 swapped; `agent_tls.rs` gets the
  loopback provider; the server installs aws-lc-rs.
- **Page:** a browser whose Cloudflare connection did not negotiate ML-KEM (`/cdn-cgi/trace`'s
  `kex=`) gets the connection dialog's "Update your browser" state instead of "open the agent".
- **Smoke:** the release smoke's handshake, certificate and Register checks speak through
  `tools/pq-handshake` (curl, `openssl s_client` and Python's ssl offer no ML-KEM on most
  runners), and a classical-only handshake must be refused.

### 5.3 Tests (written first; each with a negative control)

1. `pq_tls`: in-memory handshakes per row of §5.1, asserting the agreed group; classical-only and
   hybrid-only clients refused by the pure listeners; hybrid-only browsers accepted where allowed.
2. P2P: real quinn handshake between two `QuicIdentity`s records MLKEM768 and an ML-DSA-65 peer
   certificate; a peer announcing 0.12.17 is refused by name.
3. Native WebTransport pinned dial records ML-KEM (red before the fork change).
4. Agent: loopback refuses a classical-only and a NIST-only client; control plane unchanged.
5. STUN: RFC 5769 known-answer vectors pass on the vendored HMAC.
6. Guard `check-tls-provider-is-aws-lc.mjs`: `cargo tree -i ring` empty for every native release
   target in every workspace (a lock can list ring with nothing compiling it: weak `ring?/…`
   features, cargo#10801), no `crypto::ring` in source, no aws-lc-sys or ring in the wasm32
   trees; control: re-add one ring feature → non-zero exit.
7. The page's `kex=` parser and the dialog state; the release smoke's refused classical handshake.

## 6. Risks and open questions

- **Feature unification** brings ring back through any default (quinn, reqwest, ureq, the fork);
  the guard is the defence.
- **Older ends are cut off**: every node before 0.12.18 (C2S over TLS sees a handshake failure,
  not the named refusal), and browsers without ML-KEM on loopback (Safari before 26, older
  Firefox for HTTP/3).
- **Larger first flights**: an ML-KEM key share spreads a QUIC Initial over two datagrams; watch
  the P2P suite on hole-punched paths.
- **CI clients**: Playwright's WebKit and any system TLS used against the agent must offer ML-KEM.
- **Q8 (decided 2026-12-23):** the owner's answer is hybrid first, with a classical fallback for
  third-party HTTPS only (GitHub updates, sigstore, Turnstile, IP lookup). Our own links stay
  PQ-only as built. `THIRD_PARTY` in `pq_tls.rs` is the only list with classical groups.

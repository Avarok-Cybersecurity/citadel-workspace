# Moving the SDK's rustls provider from ring to aws-lc-rs

Owner decision 2026-12-22: move every rustls crypto provider from `ring` to `aws-lc-rs`. rustls
0.23.48 deprecates ring's provider ("no support for post-quantum algorithms",
rustls 0.23.49's `crypto::ring`, mod.rs:32). The owner's rule is post-quantum-only crypto: ML-KEM
and ML-DSA, and no new ECDSA or Ed25519. **Status: assessment and plan only, nothing built.**
Read from origin/master 92d22b305. The wtransport fork's rev 4370351 is not on master yet: PR #532
moves it there from 80f9279.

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

## 4. FIPS (flagged, not decided)

aws-lc-rs has a FIPS 140-3 module (`aws-lc-fips-sys`); the quinn, fork (`fips`/`aws-lc-rs-fips`),
rustls and rcgen features exist. It needs CMake and Go on every runner and builds slowly; under
`fips` rustls drops non-FIPS groups (`mod.rs:56-61`), so X25519 goes and the hybrid's status
depends on the module version; rcgen's ML-DSA is off under `fips`; musl, Windows and macOS-cross
need their own spike.

Decide separately. Nothing in this plan blocks it.

## 5. Plan

### 5.1 Phase A: change the provider, keep compatibility (one PR, one commit of lock moves)

**wtransport fork** (new commit on `avarok/citadel-wtransport-0.7.2` atop 4370351, after #532):
`default_crypto_provider()` returns the *installed process default* if any, else aws-lc-rs if
compiled, else ring; default features become `["self-signed", "aws-lc-rs"]` (`ring` stays
opt-in). Fork test: both features compiled plus aws-lc installed → both builders use it. Offer
upstream.

**SDK (`citadel-protocol/`):**
- `Cargo.toml:211`: wtransport `["aws-lc-rs"]`.
- `citadel_wire/Cargo.toml`: drop `quinn/default` from `std` (`:27`); quinn becomes `default-features = false, features = ["rustls-aws-lc-rs", "aws-lc-rs", "log", "runtime-tokio", "bloom", "platform-verifier"]` (`:55`, the old default minus ring); rcgen `"aws_lc_rs"` (`:61`); add a native-only `rustls = { workspace = true, features = ["aws_lc_rs", "prefer-post-quantum"] }`
    to the `cfg(not(target_family = "wasm"))` section. The unconditional `:50` stays provider-free.
- One SSOT in citadel_wire, `tls_provider()`: the installed default if any, else aws-lc-rs with
  X25519MLKEM768 first, used by `quic_certs.rs:7,97`, `tls.rs:153` and `quic_identity.rs:103`
  (replacing the ring fallback; module doc `:12-14` updated).
- reqwest: `firebase-rtdb` to `rustls-tls-native-roots-no-provider`. The `async_ip` workspace
  dependency is already provider-free.
- Dev-dependencies: `citadel_sdk/Cargo.toml:107` rcgen to aws_lc_rs; `:111` ureq to
  `rustls-no-provider` plus `platform-verifier`, or install the provider in the fixture.

**Agent workspace:** connector tokio-rustls `["aws_lc_rs"]` (`:52`) and wtransport `["self-signed", "aws-lc-rs"]` (`:59`); service reqwest `rustls-tls-webpki-roots-no-provider` (`:123`) and wtransport `aws-lc-rs`
  (`:135,188`); the five test and example `ring()` helpers become one shared `aws_lc()` helper.

**Root:**
- `citadel-workspace-internal-service/Cargo.toml:72` wtransport `aws-lc-rs`.
- Server kernel:
  - rustls `["aws_lc_rs", "prefer-post-quantum", "std", "tls12"]` (`:91`), reqwest no-provider (`:88`);
  - `tls_provider.rs` installs aws-lc-rs with X25519MLKEM768 first and the classical groups after,
    for older agents.
- `tls_test_support.rs::ring_only` becomes "classical-only server". It is the same on the wire,
  without compiling ring, and `agent_tls_tests.rs:75` flips (5.3).
- `agent_tls.rs:13-16` and operator-dashboard PLAN.md:143-151 lose "the workspace server has ring
  alone".

**Docker:** mirror the server kernel's and agent's lines in both `docker/workspace-server/*.Cargo.docker.toml`.

**tenant-worker, fuzz, wt-edge:** the lock moves only, plus wt-edge's fork rev. wt-edge keeps its
explicit `aws_lc_rs::default_provider()`, which wins whatever the fork defaults to.

**Lock files, one commit:** Cargo.lock of root, agent, SDK, fuzz, tenant-worker, wt-edge (and
`citadel-protocol/nat_lab/` if landed; #532 touches it); the fork rev in every `[patch]` incl.
docker, as #532 did; `cargo update -p citadel-wtransport -p citadel-wtransport-proto` only.

### 5.2 Phase B: restrict to ML-KEM (owner-gated, a later release)

Restrict to ML-KEM groups only: the agent's links to workspace servers (QUIC/TLS/WT C2S), tenant
DOs, wt-edge and P2P peers (`quic_identity`), and the server's C2S listener. Loopback stays mixed (Q2).

Gate: the census of field versions. Every agent since 0.15.31 offers X25519MLKEM768, and every
server from phase A does. Self-hosted servers lag, so a server older than phase A would be refused
by a restricted agent.

### 5.3 Tests (TDD, before the manifest changes)

1. **citadel_wire, in-memory rustls:** `tls_provider()` vs an aws-lc server → X25519MLKEM768;
   vs a classical-only server → X25519 (compatibility). Control: drop X25519MLKEM768 → red.
2. **citadel_wire, real quinn P2P handshake** on loopback UDP between two `QuicIdentity`s, each
   provider's groups wrapped in a recording `SupportedKxGroup` (quinn does not expose the
   negotiated group): both ends record X25519MLKEM768. Control: a `classical_only()` dialer records X25519.
3. **Server kernel:** `agent_tls_tests.rs:75` flips from "still reaches today's ring-only server"
   to "negotiates ML-KEM with the workspace server", built from `tls_provider::install`'s provider.
4. **Native WebTransport:** a pinned dial (`Tls::Pinned`) against `server_endpoint` records
   X25519MLKEM768. Today it records X25519, which is the fork bug in section 1.
5. **Phase B negative controls:** a classical-only client is refused by the restricted server
   listener (shape of `agent_tls_tests.rs:44`), and the restricted agent refuses a classical-only
   server. Mutation: put X25519 back in the restricted list → both red.
6. **Guard new script `check-tls-provider-is-aws-lc.mjs`** (wired into validate.yml):
   - for each of the 7 workspaces, `cargo tree --locked -e features -i rustls` shows no
     `rustls feature "ring"` and no `quinn-proto feature "rustls-ring"`;
   - `crypto::ring` appears in no `.rs` file;
   - for the wasm32 crates listed in §3, `-i aws-lc-sys` and `-i ring` are empty.
   - Negative control: re-add `"ring"` to one wtransport line and the check must fail with exit
     code ≠ 0, checked with `&&` and not through a pipe.
7. **Existing gates stay green:** release `smoke-agent.sh` (Windows Schannel proves the loopback
   fallback), the wasm builds (ILM, wasm client, tenant server-wasm), the SDK matrix on three OSes.

### 5.4 Release

- Phase A rides **the next agent release after 0.15.36** (#479 is closing 0.15.36 now). It sits
  on one integration branch per the mega-PR rule, and the agent and server images ship together.
- The SDK change goes back to its own repository through `scripts/monorepo-export.mjs`. That is a
  feature-set change for published-SDK users, so it needs a minor bump (0.16) or a release note.
- Phase B goes in a later release, after Q1 to Q3.

## 6. Risks and open questions

**Risks**
- **Feature unification.** Any dependency that turns ring back on puts both providers in the
  binary, and one implicit `builder()` then panics at start (the server's earlier outage). Every
  culprit found here is a default: quinn `default`, reqwest `rustls-tls-*`, ureq `rustls`, and the
  fork's `ring`. The 5.3 guard is the only defence.
- **Fork drift.** The `default_crypto_provider` change exists only in our fork until upstream
  takes it.
- **A larger first flight.** The X25519MLKEM768 key share (1184 B) spreads a QUIC Initial over two
  datagrams. Hole-punched P2P paths that lose a first flight get slower. Measure with the P2P suite
  and nat_lab.
- **Lagging self-hosted servers.** Harmless in phase A, because the classical fallback stays. Phase
  B cuts these servers off.
- **Deprecation warnings.** Staying on ring brings rustls 0.23.48+ deprecation warnings, which
  break `-D warnings` builds at the next rustls bump. This is a reason to move promptly.

**Open questions for the owner**
- **Q1.** Does hybrid X25519MLKEM768 satisfy "ML-KEM only"? Browsers and Cloudflare offer nothing
  else. Or must Citadel↔Citadel links (P2P, agent↔server) use pure MLKEM768/MLKEM1024?
- **Q2.** Should loopback browser links keep a classical fallback for clients without ML-KEM
  (older Safari, Windows Schannel)? The traffic never leaves the machine, and Citadel's PQ session
  runs inside.
- **Q3.** When can the agent refuse classical servers (phase B), given self-hosted servers?
- **Q4.** Should P2P and self-signed SDK certificates move from ECDSA P-256 to ML-DSA-65? This
  uses rcgen's `aws_lc_rs_unstable` and must be version-gated, because old peers cannot verify it.
  WebTransport cert-hash certificates must stay ECDSA by spec.
- **Q5.** Should ring be removed entirely, including the `stun` crate's HMAC (which means replacing
  stun), or only as a TLS provider?
- **Q6.** Is WebRTC DTLS (str0m `openssl-dimpl`, classical ECDHE) in scope?
- **Q7.** FIPS (§4).

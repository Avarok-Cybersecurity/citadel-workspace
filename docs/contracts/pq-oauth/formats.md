# Contract: pq-oauth formats (FROZEN 2026-12-12)

Every format below has exactly one implementation, `citadel-identity::oauth`, which the kernel,
the server wasm and the library all call. Post-quantum only: ML-DSA-65 (FIPS 204, pure, empty
context), SHA3-256, HMAC-SHA3-256. base64url means RFC 4648 §5 without padding, decoded strictly.
Known answers: `citadel-internal-service/citadel-identity/tests/contracts/pq-oauth/kat.json`
(written and checked by `citadel-internal-service/citadel-identity/tests/kat_oauth.rs`, and by the
library's tests natively and in wasm).

## 1. Grants (closed)

| id | gives | needs, at consent and every use |
|---|---|---|
| `profile` | `name`, `preferred_username` | `UseExternalApps` |
| `profile.picture` | `picture` (a `data:image/webp;base64,` URL) | `UseExternalApps` |
| `workspace` | `{name, canonical_domain, role}` | `UseExternalApps` |
| `renew` | refresh tokens | `UseExternalApps`, and the app's `refresh_allowed` |
| `identity` | `citadel_idfp`, the bound portable identity's grouped fingerprint | `UseExternalApps`, a stored binding |
| `members.read` | members the person can see, filtered as for them | `UseExternalApps`, `ViewMembers` |
| `tree.read` | node ids and names the person can view, filtered per node | `UseExternalApps`, `ViewContent` |

Read-only. **The subset rule**, computed at attempt, consent, token, refresh, userinfo and
introspect:

```
effective = ∅                         if the member is gone or banned, the app is disabled,
                                         or the member lacks UseExternalApps
          = consented ∩ max_grants ∩ { g | every permission g needs is held now }
```

`consented` is fixed at consent: a role upgrade never widens a token.

## 2. PKCE

`code_verifier` = base64url of 32 random bytes (43 characters, exactly).
`code_challenge` = base64url(SHA3-256(ASCII code_verifier)) (43 characters).
`code_challenge_method` = `SHA3-256`. The kernel compares the recomputed challenge with the stored
one in constant time.

## 3. Opaque handles

| prefix | what | body |
|---|---|---|
| `cwa_` | client id | 22 characters of `[A-Za-z0-9_-]` (16 random bytes, base64url) |
| `cwp_` | attempt | 32 random bytes, base64url |
| `cwk_` | consent ticket | 32 random bytes, base64url |
| `cwc_` | code | 32 random bytes, base64url |
| `cwt_` | access token | 32 random bytes, base64url |
| `cwr_` | refresh token | 32 random bytes, base64url |

Stored only as `hex(SHA3-256(whole handle))`. Lifetimes are protocol constants, not settings:
`ATTEMPT_TTL_S = CODE_TTL_S = 60`, `CONSENT_TTL_S = 300`, `ID_TTL_S = ACCESS_TTL_S = 600`,
`REFRESH_IDLE_S = 2_592_000`, `REFRESH_MAX_S = 7_776_000`, `DPOP_SKEW_S = 60`,
`MAX_CODE_FAILURES = 5`.

## 4. PQ-DPoP (refresh tokens bound to an app-held key, D13)

The app holds a 32-byte seed; its key is `ML-DSA-65.KeyGen(ξ = HMAC-SHA3-256(seed,
"pq-oauth-dpop-key-v1"))`. At code exchange it sends `dpop_pk` (base64url, 1952 bytes); the
kernel stores it with the refresh family. Each refresh sends

```
dpop_proof = base64url( u64be(iat) ‖ jti[16] ‖ sig )
sig = ML-DSA-65.Sign(sk, "pq-oauth-dpop-v1" ‖ 0x00 ‖ str16("POST") ‖ str16(htu) ‖ u64be(iat)
                         ‖ jti[16] ‖ SHA3-256(refresh_token))
```

`htu` = `https://W/.citadel/oauth/token`; `str16(s)` = `u16be(len) ‖ utf8(s)`. The kernel accepts
`|now − iat| ≤ DPOP_SKEW_S`, a `jti` not seen in this family within `2·DPOP_SKEW_S`, and a valid
signature under the stored key. No proof, or another key's, is `invalid_dpop_proof`.

## 5. Client assertion (confidential clients)

```
client_assertion = base64url( u64be(iat) ‖ jti[16] ‖ sig )
sig = ML-DSA-65.Sign(sk_client, "pq-oauth-client-v1" ‖ 0x00 ‖ str16(client_id) ‖ str16(endpoint)
                                ‖ u64be(iat) ‖ jti[16])
```

Key from seed as §4 with label `pq-oauth-client-key-v1`; the registration stores its public key.

## 6. ID token: JWS compact, `alg: "ML-DSA-65"`

```
header = {"alg":"ML-DSA-65","typ":"citadel-id+jwt","kid":"<fingerprint(server pk)>"}
claims = {"iss","aud","sub","iat","exp","auth_time","nonce","grants","gid"
          [,"name","preferred_username"]      with profile
          [,"citadel_idfp"]}                   with identity
token  = b64url(header) "." b64url(claims) "." b64url(ML-DSA-65.Sign(sk_W, signing_input))
signing_input = ASCII(b64url(header) "." b64url(claims))
```

- The header is exactly those three members in that order; claims are serialised by serde in the
  order above (`iat`, `exp`, `auth_time` are integers in seconds). `exp = iat + ID_TTL_S`.
- The signing input is signed as is (JOSE: the IETF ML-DSA draft's `alg`), with no domain prefix.
  It cannot collide with any other message the server key signs: those all start with an ASCII
  `citadel-…` label followed by `0x00`, and a JWS signing input starts with `eyJ` and is pure
  base64url and `.`; `sign_id_token` refuses any other shape, and `kat.json` holds the cross-role
  vectors (a well-known signature presented as a token, a token signature presented as a
  challenge answer; both refused).
- A verifier refuses, in order: shape (three parts, each strict base64url, at most 16 KiB),
  header ≠ the exact header above (any other `alg` or `typ`, extra members), `kid` ≠ the pinned
  key's fingerprint, the signature, `iss` ≠ expected, `aud` ≠ the client id, `exp + skew ≤ now`,
  `iat > now + skew`, and `nonce` ≠ expected when the caller holds one.

## 7. Pairwise subject (D5)

```
sub = base64url( HMAC-SHA3-256(K_sub, "pq-oauth-sub-v1" ‖ 0x00 ‖ str16(user_id) ‖ str16(client_id)) )
K_sub = HMAC-SHA3-256(server_seed, "pq-oauth-sub-key-v1")
```

So two apps of one workspace never see the same `sub` for one member, and `sub` stays put across
renewals and re-consent.

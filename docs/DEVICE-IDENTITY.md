# One identity across a person's devices

Status: built end to end on the owner's decisions below. That covers the SDK model, pairing,
per-device sign-in and published revocations, the agent requests, the drop box, and the UI.
"Known limits" lists what is not covered. Branches: `feat/mobile-devices` in the SDK, the agent
and this repo.

## What changes for peers

Today each device has its own ML-DSA-65 key (`AccountSigningKey`, SDK #410). A peer pins
whichever key it saw first, so a person who signs in on a new phone shows as "key changed".

With this change:

- **Identity key.** The account's key on its first device becomes the identity root. It is
  ML-DSA-65 and never leaves that device. Peers pin it. Nothing is re-keyed: every existing
  pin of a first device's key is already a pin of the identity.
- **Device key and certificate.** Every other device signs with its own ML-DSA-65 key and
  presents a `DeviceCertificate` that the identity made for it. The certificate covers:
  - the device id (16 random bytes);
  - the device's public key;
  - when it was issued;
  - the account's revocation epoch at issue time.

  It is signed under `citadel-device-cert-v1` and names the identity key in the signed bytes.
- **Kex.** A certified device signs its key-exchange stage under `citadel-p2p-kex-v2`. The
  signed bytes are SHA3-256(identity key), then SHA3-256(certificate signature), then the
  existing transcript. That binding stops a relay from moving the device's signature under a
  certificate from another identity. The certificate travels in `KexAuth.device`, and the
  revocation list in `KexAuth.revocations`. Both sit inside the existing
  `PeerSignal::Kex { auth }`, so the P2P frame is unchanged.
- **Peer decision** (the SDK's `kex_auth_judge` module):

  | Pinned | Stage signed by | Result |
  |---|---|---|
  | nothing | identity I, or a device I certified | pin I |
  | I | I, or a device I certified and has not revoked | verified, no change shown |
  | I | a device I revoked | refused (error 690) |
  | device key D (from before certificates) | device D, with a certificate from I | pin moves to I |
  | anything else | a valid key | refused as "key changed", and the person is asked |

- **Revocation.** The identity signs a `RevocationList`: the whole set of revoked device ids at
  a monotonically increasing epoch (`citadel-device-revocations-v1`).
  - A peer keeps the highest-epoch list it has verified for each pinned identity, so a
    replayed older list never undoes a revocation.
  - Every device carries the identity's current list in its kex, so peers learn about a
    revocation from any of the person's other devices.
  - A list the identity did not sign is refused (error 691).
- **Migration of other devices.** A device that already had its own key, and that peers had
  pinned, joins the identity with that same key as its device key. Its signature covers the
  identity key, so a peer accepts the move "because it is signed by that old key": only the
  holder of the pinned key can move the pin, and only to the identity that certified it.

## Approving a new device (QR)

```text
new device                       drop box (the UI's site)   existing device (holds identity)
offer = {device key, ML-KEM-1024 key, nonce, time}
QR = 0x01 ‖ SHA3-256(offer)  ─── shown ───────────────▶ scanned
           offer ──────────────▶ /pair/v1/<digest> ─────▶ fetched; digest must match QR
           ◀── hello = {identity key, ML-KEM ciphertext} ──
both screens: 6-digit code = HKDF(ML-KEM secret, offer digest, identity, ciphertext)
person confirms on both ──▶ grant = ChaCha20-Poly1305(k, aad = offer digest,
                                    {certificate, revocation list, enrolment grant})
```

Code: `citadel_user::device_pairing` (`JoiningDevice` → `HeardPairing` → `ConfirmedJoin`, and
`ApproverPairing` → `ConfirmedApproval`).

- **Which drop box.** Both pages use the site they were served from, `https://work.avarok.net`
  in production. The new device has no account, so it cannot know a workspace, and the UI is
  served from no tenant's host. `tenant_origin` in the QR text is that site. It says where the
  blobs wait, and nothing else: it is not a secret, not signed, and no agent acts on it.
- **Which server the new device signs in to.** The sealed grant says it: the account's server as
  its owner typed it, next to the one-time enrolment that only that server accepts. A code shown
  for nobody in particular joins the account of whoever approves it and confirms the digits.
  That was so with a drop box per tenant too: the digits, not the origin, are what tie the two
  devices together.
- **Why the QR carries a digest.** A post-quantum offer (an ML-DSA-65 key plus an ML-KEM-1024
  key) is about 3.5 kB, and a QR code holds at most 2,953 bytes. So the QR carries a 33-byte
  commitment and the relay carries the offer. Scanning the code authenticates the offer.
- **Why the short code.** The relay, or anyone who saw the QR, can fetch the offer and answer
  it first with their own identity. The new device would then derive a code the real approver
  does not show. The person sees two different codes and stops.
- **Confirmation is enforced by type.** Only `ConfirmedApproval` can seal a grant and only
  `ConfirmedJoin` can open one. Skipping the short-code confirmation is not a reachable state.
- **Replay.** The approver records each offer nonce it answered (`UsedOffers`) and refuses a
  second answer. Records are pruned after the 10-minute offer lifetime, which keeps the record
  bounded. A grant opens only under the pairing it was sealed for: the key and the AAD both
  bind the offer digest.
- **What the new device checks.** The certificate verifies under the identity the hello named.
  It is for this device's own id and key. The list in the grant verifies and does not revoke
  this device.

### A device that still holds a copy of the account

A device that was removed, or whose account was recovered elsewhere, keeps a copy it can no
longer open. Pairing replaces it under one rule: the same account (CID and username), on the same
recorded server, with no session of it on this device. Anything else is refused and nothing
changes. An account that pinned its server's key at registration is replaced only while the
server still publishes that key; if the key cannot be read, the pairing is refused.

Where no key was pinned, that is enough. The grant is sealed to this device by one that already
owns the account, after two people compared codes, so it says more about the account than the old
copy does. Neither the grant nor a device sign-in carries a server key, so there is none to pin.

The new record is saved only after the server enrolled the device. What the old one kept
(conversations, unsent messages, files' keys, the pin) is set aside in the agent's own record
first and put back into the new one, at the next start if the agent stopped in between
(`kernel/pairing/replace.rs`, `set_aside.rs`).

## Threat model

| Adversary | Can | Cannot |
|---|---|---|
| Relay / server | see offers, hellos and sealed grants (sizes, timing, digest); withhold or delay any of them; withhold revocation lists; refuse service | read a grant; forge a certificate or list; make the two short codes match; move a device under another identity; roll a peer back to an older list it has seen |
| Someone who photographs the QR | fetch the offer and answer first | complete pairing, because the codes differ and the person declines |
| Holder of a stolen, revoked device | keep signing with it | connect to any peer that has seen the newer list, from another device or from a server that serves it |
| Holder of a stolen identity device (the root) | certify devices and sign lists | be stopped by revocation, because the root cannot be revoked (see decision 3) |
| Quantum adversary | — | anything above: all signatures are ML-DSA-65 and the KEM is ML-KEM-1024; there is no classical signature or exchange |

## What the server learns

- **Drop box (before sign-in):** an offer digest, the offer (public keys only), one hello, the
  size of the sealed grant, a handover proof when there is one, and the timing. On the shared box
  also the network (an IPv4 address or an IPv6 /48) that began the pairing, to cap how many it
  holds. All of it lives at most 10 minutes, and blobs are deleted on first read. Nothing is
  listed and nothing is logged.
- **Enrolment:** that the account added a device, the device id and label the approver chose,
  and that device's ratchet bundle. The enrolment grant is stored only as SHA3 of its secret.
- **During kex:** which identity and which device id signed each stage, and each revocation
  list. Together these give the number of devices an account uses and which one is active.
  Device ids are random.
- **Revocations:** the account's published list (revoked ids and the epoch), which is public by
  design, and the identity public key it was first published under.
- **Push:** the SHA3 of each device's wake key, inside its certificate.

## Owner decisions (2026-12-04)

1. **Multi-device sign-in (option A).** The server holds one ratchet bundle per device, up to
   16. A signed-in, full-scope session issues a one-time enrolment grant. The grant lasts 10
   minutes, is spent even by a failed attempt, and is bound to the new device's id and to the
   SHA3 of its ML-DSA key. It rides in the sealed pairing grant. The new device spends it in a
   register-shaped exchange. It reveals the secret only inside the post-quantum channel, signs
   the transcript with its device key, and receives its own bundle. From then on it signs in
   with no password and no phrase. An account whose policy demands a password and a security
   key refuses devices (error 694). A single-bundle account's bundle becomes device #1 on its
   first grant. Recovery clears every enrolled device.
2. **Pairing drop box**: `/pair/v1/<digest>/<slot>`. It is write-once and read-once, keeps blobs
   10 minutes, caps them at 32 KiB, and rate-limits per address and per digest. The one the app
   uses is on the UI's own host (2026-12-11): 256 Durable Objects (`PairingShard`), picked by the
   digest's first byte, each holding at most 1,024 pairings and at most 16 from one
   network, so people behind one carrier address do not lock each other out. Each
   tenant's host answers the same paths from that tenant's own object, with 256 pairings.
3. **Root on one device, with handover.** "Make another device the primary" seals the root
   into the grant after both people confirm the six digits. The new primary installs it and
   signs a proof over the offer digest and its device id. Only that proof, passed back through
   the drop box, lets the old primary delete its root and become a certified device. An early
   tap, a forged proof or no proof leaves the root where it was. Losing every device loses the
   identity, and peers then see "key changed". The UI says so wherever the last device is
   removed and before a handover.
4. **The server publishes revocation lists.** The primary publishes before it certifies anything
   the server later checks: its own wake key, or a device it approves. Until its first revoke
   that is an empty list at epoch 0. The first publish pins the identity key. A later
   list must be signed by it and carry a higher epoch, and it removes the revoked devices'
   bundles. The server swaps the stored list into every relayed kex whose sender's is older. A
   peer therefore refuses a revoked device (690) even when that device talks only to it.
5. **Wake keys are certified.** A certificate carries the SHA3 of the device's ML-KEM-768 push
   wake key. The workspace server is to store a push registration only when that digest, the
   device id and the published list all agree, and to drop a revoked device's push targets. That
   check lives with the push code, on the push lane's branch.

## Staying signed in (2026-12-11)

- **The device's key is what brings it back.** The server grants a stay-signed-in credential only to
  a sign-in proved with a password, a security key or a phrase (the SDK's post-quantum sign-in), so a
  session opened with the device key is not kept past a reload of the page that runs the agent.
- **After a reload**, or when the in-page agent was replaced, the page signs such a device back in
  with its key, unasked. It first waits about two seconds for a kept sign-in to return by itself,
  so the two never happen at once.
- **"Sign in again"** on that device uses the key, with nothing typed. So whoever holds the unlocked
  device can return to an account whose stay-signed-in time ran out. Removing the device from the
  account is what ends that.
- **Signing out on purpose** forgets that the device has a key, so the page then asks for a
  password or a security key. The key itself stays on the device until it is removed.
- **A removed device** is signed out at once. Its key is refused, and the page says it may have been
  removed and how to sign in.

## Known limits

- **Messaging is keyed by account.** Two devices of one account stay signed in to a tenant
  workspace at once (seen in the real app, 2026-12-11: the primary removed a phone that was
  signed in beside it). Peers, mailboxes and groups are still keyed by CID, not by device.
- **A device's key is as good as its agent.** The sign-in rules below are the page's. Another
  local program that can reach this device's agent can ask it to sign in with the device key.
- **Restart during a handover.** If the old primary's agent restarts before the proof arrives,
  the pending handover is forgotten. Both devices then hold the root, and peers verify both.
- **Wake keys need the root.** A certified device whose wake key changes has to pair again.
- **Unauthenticated label.** The device label in an offer is not authenticated. The six digits
  are what identify the device.

## What is built and proved

- **SDK** (`feat/mobile-devices`): certificates, revocation lists, pairing, the kex judge,
  per-device bundles, enrolment grants, device sign-in, published lists and certified wake keys.
  Every forgery has a unit test. Localhost integration tests cover:
  - certified, uncertified, revoked and migrated peers;
  - enrolment with no password while device #1 stays enrolled;
  - forged, reused, wrong-key and wrong-device grants;
  - a revoked device refused at sign-in and at the peer;
  - an older list refused;
  - the server app learning revocations.
- **Agent** (`feat/mobile-devices`): device standing, pairing, enrolment, handover on proof,
  revocation publishing, and certified wake keys. An end-to-end test runs three agents and a
  server: join, password-less sign-in, the peer sees the same identity verified, revoke and
  refusal, handover.
- **Drop box** (tenant worker): Miniflare tests for each slot rule, expiry, limits, sharding, CORS
  and tenant isolation, and the page's own drop-box client against the production routing at the
  address the UI is served from.
- **UI:** "Add a device", "Sign in with another device", device list and revoke, and handover.
  A Playwright gate (`check:device-pairing`, Chromium and WebKit) feeds a canvas QR code through
  a fake camera, through both the native and the wasm decoder.
- Every check above has a negative control that was run red and then restored.

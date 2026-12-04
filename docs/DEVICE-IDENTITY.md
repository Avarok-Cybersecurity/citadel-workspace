# One identity across a person's devices

Status: the model and the pairing cryptography are built and tested in the SDK. The agent
keeps pins per identity. A new device cannot yet sign in without the password, and pairing
has no transport yet, because of two conflicts with how accounts work today. See "Owner
decisions". Branches: `feat/mobile-devices` in the SDK, the agent and this repo.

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
new device                       relay mailbox              existing device (holds identity)
offer = {device key, ML-KEM-1024 key, nonce, time}
QR = 0x01 ‖ SHA3-256(offer)  ─── shown ───────────────▶ scanned
           offer ──────────────▶ mailbox[digest] ───────▶ fetched; digest must match QR
           ◀── hello = {identity key, ML-KEM ciphertext} ──
both screens: 6-digit code = HKDF(ML-KEM secret, offer digest, identity, ciphertext)
person confirms on both ──▶ grant = ChaCha20-Poly1305(k, aad = offer digest,
                                    {certificate, revocation list, account material})
```

Code: `citadel_user::device_pairing` (`JoiningDevice` → `HeardPairing` → `ConfirmedJoin`, and
`ApproverPairing` → `ConfirmedApproval`).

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

## Threat model

| Adversary | Can | Cannot |
|---|---|---|
| Relay / server | see offers, hellos and sealed grants (sizes, timing, digest); withhold or delay any of them; withhold revocation lists; refuse service | read a grant; forge a certificate or list; make the two short codes match; move a device under another identity; roll a peer back to an older list it has seen |
| Someone who photographs the QR | fetch the offer and answer first | complete pairing, because the codes differ and the person declines |
| Holder of a stolen, revoked device | keep signing with it | connect to any peer that has seen the newer list, from another device or from a server that serves it |
| Holder of a stolen identity device (the root) | certify devices and sign lists | be stopped by revocation, because the root cannot be revoked (see decision 3) |
| Quantum adversary | — | anything above: all signatures are ML-DSA-65 and the KEM is ML-KEM-1024; there is no classical signature or exchange |

## What the server learns

- **During pairing** (once a mailbox exists): an offer digest and the offer (public keys only),
  the approver's identity public key (which it already relays in kex), one ML-KEM ciphertext,
  the size of the sealed grant, and the timing. It learns that the account added a device, and
  when. It does not learn the certificate's contents until that device uses it in a kex it
  relays. It never sees a secret key.
- **During kex:** which identity and which device id signed each stage, and each revocation
  list. Together these give the number of devices an account uses and which one is active.
  Device ids are random and carry no name or label.
- **Revocations:** the revoked ids and the epoch, which is public by design.

## Owner decisions

1. **A second device cannot sign in today, with or without the password.** The SDK keeps one
   ratchet bundle per account on the server. Connect needs that bundle locally (otherwise it
   fails with `SessionClientNotLoaded`). The only way to reach an account from a new device is
   the recovery lane, which installs the new device's bundle *in place of* every other device's
   (`pq_sign_in/recover`). So "the new device never needs the password" cannot be met by sending
   account material in the grant: copying the bundle would leave two devices driving one
   ratchet. I did not weaken sign-in. Options:
   - **A. Multi-device bundles (recommended).** The server holds one bundle per device. An
     authenticated session obtains a one-time, short-lived enrolment grant. The grant rides
     inside the sealed pairing payload. The new device runs a register-shaped key exchange that
     spends the grant and gets its own bundle. Servers still only verify and clients compute;
     the grant is a server-issued secret proved like any factor, and can be bound to the
     device's ML-KEM key. This is an SDK lane: account storage, a new DO_REGISTER sub-flow, and
     per-device revocation on the server (which then also serves the revocation list).
   - **B. Pairing certifies only.** The new device still runs the recovery lane with the phrase,
     and the old device is signed out. Pairing just carries the identity, so peers see no
     change. This is not multi-device.
   - **C. Password on the new device**, after A exists, for people who prefer it. A and C are
     not exclusive.
2. **Pairing needs a pre-sign-in mailbox.** The new device has no session, so it cannot use any
   relay that exists today: peer mail needs two registered accounts. Options:
   - a server mailbox keyed by the offer digest, reachable before sign-in, rate-limited per IP
     and per digest, holding opaque blobs for 10 minutes;
   - the same thing on the hosted relay (Durable Object) as an HTTPS endpoint.

   Both learn only what is listed above. Choosing A in decision 1 makes this part of the same
   lane.
3. **Where the identity secret lives, and recovery when every device is lost.** I have built
   the strict option: the root secret stays on the first device, and only that device approves
   or revokes. Options:
   - **(a) Root on one device (built).** Losing that device loses the ability to add or revoke
     devices. The account then starts a new identity, and peers see one "key changed".
   - **(b) Root copied to every approved device** inside the grant. Any device can approve and
     revoke, but a stolen device holds the root, so revoking it means nothing. This is weaker:
     not recommended.
   - **(c) Root on one device, plus an escrow** wrapped under the recovery phrase's seed or a
     WebAuthn PRF key and stored on the server as ciphertext. After losing every device, the
     recovery lane also restores the identity, and peers see no change. The server holds
     ciphertext only, but a phrase compromise now also compromises the identity.
   - **(d) Hand the root over** to a chosen device when the person retires the old one. This
     needs a "make this the primary device" flow.
4. **Server-served revocation lists.** Today peers learn about revocations from the kex of the
   person's other devices. A thief who only ever talks to peers from the revoked device is
   caught only if the server attaches the list. That needs per-account list storage on the
   server, and comes with A.

## What is built and proved

- **SDK** (`feat/mobile-devices`):
  - `citadel_user::device_cert` and `citadel_user::device_pairing`, with unit tests for each
    forgery: a certificate field changed, another issuer, a list changed or rolled back, a
    replayed offer, a hello from a third party, a forged certificate inside a valid grant, a
    grant from another pairing, a QR for another offer, an expired offer.
  - `kex_auth_judge` and `kex_auth_device`, with unit tests.
  - Four localhost P2P scenarios over a real server, in the SDK integration test
    `a_certified_device_connects_as_its_identity`: certified, uncertified, revoked and
    migrated.
  - Each check above has a negative control that was run red and then restored.
- **Agent** (`feat/mobile-devices`): the pin book keeps lists, moves migrated pins and loads
  older books.
- **Not built yet:**
  - device standing in the agent (signing as a certified device, the revocation request,
    persisting the identity's list);
  - pairing requests and their mailbox;
  - the "Add a device" UI (QR, BarcodeDetector with a wasm fallback);
  - the Playwright pairing spec.

  Building these before decisions 1 and 2 would wire one end of a flow whose other end, the
  new device's sign-in, does not exist yet.

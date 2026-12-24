# Wake notices: the sender's text

Status: options for the owner, 2026-12-22. v1 ships without text: a notice carries the sender and
the kind, and the worker shows the generic text.

**The hard constraint:** the server never sees the text, whether that is the title or the preview.

## The budget

RFC 8291 caps a push's plaintext at **3993 bytes**. Sizes as built:

| Part | Bytes |
|---|---|
| The wake seal (`citadel-wake-seal`): header 2, ML-KEM-768 ciphertext 1088, Poly1305 tag 16 | 1106 |
| ML-DSA-44 signature | 2420 |
| Notice v2: 26 bytes fixed (version, kinds, times, lengths), 58 with a text digest, plus six strings | ~226 / ~258 |

The six strings are: server ~25, account ~35, device id 32, sender ~35, display name ~30, link
token 43.

A v1 notice (no digest) is therefore about **3752 bytes**, which leaves about **241 bytes**; one
that carries a text digest is about **3784**. Every string is
length-prefixed and may run to 255 bytes, so any text budget has to come with caps on the
strings (below).

## Options

### A. The sender seals the text separately, with a second ML-KEM ciphertext

- The server seals and signs the notice as v1 does.
- The sender's device seals the text to each recipient device's wake key on its own.

**Bytes:** 3784 + 1106 + text ≈ **4890 + text**. This is over the cap by more than 900 bytes,
so with ML-DSA-44 it does not fit.

**What the server learns:** nothing of the text.

**With FN-DSA-512** (666-byte signature): about 3150 + text, so roughly 840 bytes of text. It
would also need only one round trip, and the sender would never see the notice. FN-DSA is not
standardised yet (FIPS 206 unpublished; see the decisions file), so this is not available today.

### B. The sender seals [signed notice ‖ text] once per device (recommended)

1. The sender asks for a send with `text_commitment = SHA-256("citadel-wake-text-v1" ‖ salt16 ‖ text)`.
   The salt is 16 random bytes the sender chooses.
2. The server applies the v1 rules, counts the send, mints the link, and signs one notice per
   recipient device with the commitment in its digest field. It returns, for each device, the
   signed notice and that device's wake KEM key with its certificate.
3. The sender's device checks each certificate against the recipient's published identity. It
   then seals `signed notice ‖ salt ‖ length ‖ text ‖ padding` to each device and hands the
   sealed blobs back.
4. The server checks each blob's size against what it issued and pushes it. A blob that has not
   come back within about 30 seconds is replaced by a v1 notice with no text.

**Bytes:** 3784 + 16 (salt) + 1 (length) + text. With typical strings that leaves about **190
bytes** of text. To guarantee a budget, the text goes in a fixed **160-byte** slot, padded, with:
- the display name capped at 64 bytes;
- the server, account and sender names capped at 64 bytes each.

The designer states "up to 160 bytes" and truncates on a character boundary.

**What the server learns:**
- that the sender attached text;
- nothing of its length, because the slot is fixed;
- nothing of its content.

The commitment is salted, so the server cannot test guesses such as "ok" against it.

**What the sender learns:** how many devices the recipient has and their device ids, and the
recipient's link token. The token resolves only for the recipient's account (stage 2), so the
sender cannot use it.

**Forgery:**
- *Push service or anyone in between:* cannot read the notice (ML-KEM) and cannot alter it (the
  AEAD and the server's signature).
- *The sender:* cannot forge the server's part, because the notice is signed. It can only choose
  to withhold the blob, and the timeout then sends text-less notices.
- *The server:* cannot read real text. It can, however, write a fake preview: nothing the sender
  signs binds the text, and a sender signature (ML-DSA-65, 3309 bytes) does not fit. That is the
  same power the server already has over the signed `sender` field: it can already claim that
  someone woke you.
  - The preview is therefore labelled as a preview.
  - Opening the notice shows the real message, which the P2P channel authenticates end to end.

**Replay:**
- The notice names its device and its expiry, so it is refused on another device or after it
  expires.
- The text cannot move to another notice, because the commitment is signed.
- A whole blob replayed before it expires is caught by stage 4's seen-token set.

**Cost:** two round trips for the sender, and a new `WakeNotices::Seal` request.

### C. Fetch the text when the push arrives

Not available. The owner decided against any fetch per push. The service worker also has no PQ
session to fetch over.

### D. The agent shows the text it already holds (desktops only)

- `LiveSessionWake` delivers through the recipient's own agent, which already holds the E2E
  plaintext of P2P messages.
- For a message notice, the agent can show the message's own text without any budget.
- This covers desktops with the agent, not phones or a closed browser.
- It is complementary to B, not a replacement.

### E. Drop the inner ML-KEM seal

Rejected. The push would then be protected only by RFC 8291's classical P-256 encryption, and
the policy is post-quantum only.

## Decision (owner, 2026-12-22): D only

- No preview text in any push, on any device: sender and kind only.
- The agent shows the message text it already holds on desktops (stage 3c).
- B and A below remain future options; nothing in notice v2 has to change to add B.

## Recommendation (as written before the decision)

1. **v1 (now):** sender and kind only, as built in 3a.
2. **Next:** B, with the fixed 160-byte slot and the string caps, plus D for agent desktops.
   Notice v2 already carries the digest field, so B needs no change to the notice format.
3. **Revisit A** when FIPS 206 is final and `fn-dsa` reaches 1.0. A then fits with about 840
   bytes, needs one round trip, and hides the recipient's devices from the sender.

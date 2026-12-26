# Cloudflare MoQ and Realtime SFU as transports: investigation and design

Status: research and design only, for owner review. Nothing here is built. Written on 2026-12-21
against `origin/master` at 0820fb955. Cloudflare facts come from public Cloudflare, IETF, WebKit,
caniuse and Chromium pages fetched on 2026-12-21 and are cited by URL. Repo facts cite `path:line`.
Paths are relative to the repository root.

## 1. The answer in one screen

| Use case | Today | Best Cloudflare option | Verdict |
|---|---|---|---|
| **1:1** (call, screen share, data) | Citadel P2P: Direct, then TURN, then the Durable Object relay | none is better | **Keep Citadel P2P.** A relay hop adds latency and cost and removes nothing we lack. Cloudflare TURN is already our last-resort relay |
| **1:many** (live stream, webinar, a screen share to a large room) | not possible beyond the mesh caps of 8 video / 12 audio | **Realtime SFU now; MoQ when it reaches GA** | **Add the SFU as a fan-out transport.** One upload, Cloudflare fans out. MoQ is a better shape for broadcast, but it is beta, has no per-track auth, and allows only 10 tokens per relay |
| **many:many** (group calls above 4) | full mesh, capped at 8 / 12 | **Realtime SFU** | **SFU above 4 participants.** It replaces the "forwarder election" and "server fan-out" items that `topology-design.md` §5 rates research-grade |
| **Data streams** (live cursors, presence, telemetry, broadcast state) | reliable path through the DO, or P2P per pair | MoQ tracks (later); SFU DataChannels (now) | **1:1 and durable data stay Citadel.** Live fan-out goes on the same fan-out transport as media. Files stay on Citadel FileTransfer (owner rule: one way to send files) |

**End-to-end encryption is preserved in every case.** The relay only ever receives `SealedObject`s:
SFrame-format ciphertext (RFC 9605) under per-sender keys derived from our ML-KEM-1024 TreeKEM group
secret. Section 5 describes the scheme and section 6 lists what the relay still learns.

## 2. What we have today (from the code)

| Path | What it is | Evidence |
|---|---|---|
| Browser to agent | Loopback WebTransport to the installed agent, pinned by certificate hash, with a WebSocket bridge and an in-page agent as fallbacks | `citadel-workspaces/src/lib/mobile-onboarding/transport-candidates.ts:1-14`; `citadel-internal-service/citadel-internal-service-connector/src/io_interface/webtransport/mod.rs:1-7` |
| P2P (Citadel protocol) | The connection is delivered over the server relay first, then upgraded in the background to Direct or TURN | `citadel-internal-service/citadel-internal-service/src/kernel/requests/peer/dial.rs:178-197`; `citadel-protocol/citadel_proto/src/proto/peer/p2p_campaign.rs` |
| TURN | Our own coturn on turn1/turn2 (OVH): REST-secret credentials minted only by the tenant Worker, 2 servers per answer by rendezvous hashing. Cloudflare Realtime TURN is the last resort | `deploy/turn/inventory.json`; `deploy/tenant-worker/control/turn/pool.mjs:64`; `deploy/tenant-worker/control/turn/cloudflare.mjs`; `deploy/tenant-worker/control/ice.mjs:43` |
| WebTransport edge | `wt-edge` on turn1/turn2: browser WebTransport in, the workspace's WebSocket out. It "holds no keys and parses nothing". Sessions migrate onto it make-before-break | `deploy/wt-edge/src/lib.rs:1-4`; `citadel-protocol/citadel_proto/src/proto/session_migrate.rs` |
| DO relay | `WorkspaceServerV2` hosts the Citadel server node in wasm and forwards P2P packets by `target_cid` without decrypting them | `deploy/tenant-worker/worker.mjs:53`; `citadel-protocol/citadel_proto/src/proto/packet_processor/raw_primary_packet.rs:231` |
| Calls and screen share | Not WebRTC media. WebCodecs encode, then `MediaSend`, packetized by `citadel_media` and carried as Citadel UDP datagrams, falling back to the reliable channel. Group calls are a full mesh: `MAX_VIDEO_PARTICIPANTS = 8`, `MAX_AUDIO_PARTICIPANTS = 12` | `ARCHITECTURE.md:319-418`; `citadel-internal-service/citadel-internal-service-types/src/lib.rs:1794,1813`; `citadel-workspaces/src/lib/call/call-state.ts:122-123` |
| Path selection | `PathSelector::step` with hysteresis, driven every 2 s per traffic class. Make-before-break moves, a warm standby route, `PeerPathChangedNotification` to the UI | `citadel-protocol/citadel_types/src/proto/path_selector.rs:20,69`; `citadel-protocol/citadel_proto/src/proto/peer/p2p_select_driver.rs:32-57`; `citadel-internal-service/citadel-internal-service-types/src/lib.rs:939` |
| Group keys | A post-quantum TreeKEM CGKA: ML-KEM-1024 leaves, HPKE-style ML-KEM + ChaCha20-Poly1305 path secrets, SHA3/BLAKE3 schedule | `citadel-protocol/citadel_treekem/src/lib.rs:1-14`; `src/crypto.rs:54` |

Today **media is never seen in the clear by any relay**: Citadel encrypts each pair end to end, and
TURN, the wt-edge and the DO forward ciphertext. The cost is the mesh. Citadel's encryption is
per pair, so a relay that fanned out would have to decrypt and re-encrypt for every recipient
(`ARCHITECTURE.md:386-390`). That is why the caps exist. A fan-out transport needs **one
ciphertext readable by every member**: a group key, which TreeKEM already provides.

## 3. Cloudflare Realtime SFU

- **How it works:** anycast WebRTC, every component behind a single IP. "There is no 'room'
  concept": a session is one `RTCPeerConnection`. A publisher pushes a track
  (`tracks/new`, `location: "local"`). A subscriber pulls it with `location: "remote"` and the
  publisher's `sessionId` and `trackName`. Each track spreads through a cascading fan-out tree, and
  NACKs are handled near the user.
  https://blog.cloudflare.com/cloudflare-calls-anycast-webrtc/ ·
  https://developers.cloudflare.com/realtime/sfu/concepts/sessions-tracks/
- **API and auth:** `https://rtc.live.cloudflare.com/v1`, `Authorization: Bearer <APP_SECRET>`. The
  App Secret must stay on a backend (https://developers.cloudflare.com/realtime/sfu/api/). For us
  that backend is the tenant Worker, exactly as it already mints TURN credentials.
- **Status and price:** GA (April 2025). $0.05/GB egress, the first 1,000 GB a month free (shared
  with TURN), ingress free, and TURN traffic to the SFU not billed twice.
  https://developers.cloudflare.com/realtime/sfu/platform/pricing/
- **Limits:** 50 requests/s per session, 64 tracks per request, no fixed maximum per session. A
  track with no packets for 30 s is collected, and a session can be reused for 30 s after a drop.
  https://developers.cloudflare.com/realtime/sfu/platform/limits/
- **Codecs:** H.264, H.265, VP8, VP9, AV1, Opus and G.711. Simulcast by RID with per-subscriber
  `preferredRid` (https://developers.cloudflare.com/realtime/sfu/features/simulcast/).
- **DataChannels: yes, arbitrary data, one-to-many.** A publisher creates a named channel and many
  subscribers receive it. At most one subscriber with `canReply` may reply, and only to the
  publisher. Channels are `negotiated: true` with the ID the API returns, reliable and ordered by
  default, or partially reliable with `maxRetransmits` / `maxPacketLifeTime`.
  https://developers.cloudflare.com/realtime/sfu/features/datachannels/
  No message-size limit is documented (**unverified**).
- **Browsers:** the docs say only that support "depends on the WebRTC implementation". There is no
  official matrix (**unverified**). WebRTC itself is universal, including Safari and iOS.
- **E2EE passes through.** Cloudflare's own encrypted calling app needed "no changes to the SFU".
  It uses MLS and per-frame encryption, through Chrome's legacy `createEncodedStreams()`.
  https://blog.cloudflare.com/orange-me2eets-we-made-an-end-to-end-encrypted-video-calling-app-and-it-was/
- **Not useful to us:** the WebSocket adapter (one track, PCM or 1 fps JPEG, a media bridge and
  not a browser transport) and RealtimeKit (a UI SDK that owns room logic and keys).

## 4. Cloudflare MoQ (Media over QUIC)

- **How it works:** publish/subscribe of *tracks* made of *groups* of *objects*, over QUIC or
  WebTransport, which is "required for use in a web browser". Every Cloudflare location (330+
  cities) is a relay, and "one upstream subscription can fan out to serve thousands of downstream
  viewers". The relay "never has to look inside the data it forwards".
  https://blog.cloudflare.com/moq/ · https://blog.cloudflare.com/moq-relays/
- **Status: beta.** "Free to use during the beta period", with relays provisioned per account
  since 2026-07-31. GA pricing is signalled at about $0.05/GB outbound, with no date.
  https://developers.cloudflare.com/moq/
- **Draft:** draft-18 is recommended (`https://draft-18.cloudflare.mediaoverquic.com`), and
  draft-16 and -14 still work. Draft-18 has SUBSCRIBE, PUBLISH, namespace discovery, prefix
  subscription, FETCH and TRACK_STATUS.
  https://developers.cloudflare.com/moq/feature-matrix/ ·
  https://datatracker.ietf.org/doc/html/draft-ietf-moq-transport-18
- **Auth is the blocker for multi-tenant use.**
  - A relay holds at most 10 tokens. Each is either publish+subscribe or subscribe-only.
  - Expiry runs up to one year. Tokens travel in the URL path, so they land in access logs.
  - Permission is per relay, not per track.
  - In-band standards (C4M, Privacy Pass) are planned.
  - https://developers.cloudflare.com/moq/llms-full.txt
  - Consequence: we cannot mint a short-lived, per-member, per-track credential. The only isolation
    is one relay per call or stream, and the relay-count limits are not published (**unverified**).
- **Data:** tracks carry any timed bytes. Cloudflare's own non-media example is live sports scores.
- **Browsers:** WebTransport is in Chrome, Edge and Firefox. Safari 26.4 (March 2026) added
  WebTransport over HTTP/3 with datagrams and an HTTP/2 fallback
  (https://webkit.org/blog/17862/webkit-features-for-safari-26-4/). A third-party report says iOS
  26.4 lacks datagrams (WebKit bug 322201, **unverified**). MoQ uses streams, so that matters less.
  Cloudflare documents no fallback for clients without WebTransport.
- **Libraries:** `moq-rs` (Cloudflare's fork, `draft-18-dev`), `moq-js`, moq.dev. Whether
  moq.dev's `@moq/lite` works against the draft-18 relay is **unverified**.
- **No published limits:** object size, tracks and connections are all **unverified**.

## 5. End-to-end encryption: the relay sees only ciphertext

**Rule:** no transport API in this design accepts plaintext. The only type a transport takes is a
`SealedObject`, and only the sealer can construct one (section 7).

**Keys (post-quantum).** Each call or stream is a TreeKEM group (`citadel_treekem`, ML-KEM-1024).
For every epoch `e` and every sender leaf `s`, both sides derive:

```
base_key[e,s] = HKDF-SHA3-512(epoch_encryption_secret[e],
                              "citadel-fanout-v1" ‖ stream_id ‖ u32be(s))
```

That value is the SFrame base key (RFC 9605 §4.4, https://www.rfc-editor.org/rfc/rfc9605.html):
- cipher suite `AES_256_GCM_SHA512_128` (0x0005), the only 256-bit suite in RFC 9605;
- `KID = u64(e) << 16 | s`;
- `CTR` is SFrame's per-sender counter.

Only symmetric primitives touch media, so the post-quantum strength comes from the ML-KEM key
agreement under them. Key derivation and sealing are Rust on `wasm32-unknown-unknown`, running in
a dedicated worker: the client computes.

**Where frames are sealed:**

| Mode | What is sealed | Browser API | Notes |
|---|---|---|---|
| **SFU DataChannel** (recommended first) | the WebCodecs chunk we already produce, before `MediaSend` | none new: `RTCPeerConnection` + `RTCDataChannel` | keeps the current encode pipeline. Unreliable channels (`maxRetransmits: 0`) for media, reliable ones for data. "Simulcast" is one channel per layer, and the receiver picks one. No SFU bandwidth estimation per layer |
| **SFU media track** (later, if quality demands) | the encoded frame inside `RTCRtpScriptTransform` | Encoded Transform: Chrome/Edge 141+, Firefox 117+, Safari and iOS 15.4+ (https://caniuse.com/mdn-api_rtcrtpscripttransform) | gives the SFU's simulcast, NACK and PLI. Native `SFrameTransform` is not shipped in any browser (https://groups.google.com/a/chromium.org/g/blink-dev/c/QeosFeu-d8A), so SFrame runs in our wasm inside the transform |
| **MoQ object** | the object payload, per **draft-ietf-moq-secure-objects-01** (SFrame-based, July 2026, adopted by the working group, not final; https://datatracker.ietf.org/doc/draft-ietf-moq-secure-objects/) | WebTransport | group and object IDs stay clear but authenticated. Cloudflare has not stated support for the draft, but the relay does not parse payloads, so this should work (**unverified**) |

**Membership change:**
- **Join:** a TreeKEM Add commit starts a new epoch. Senders switch to `e+1` once the commit is
  acknowledged. The joiner cannot read frames from before it joined.
- **Leave or remove:** a Remove commit starts a new epoch at once, and the removed member cannot
  derive `e+1`.
- **Grace window:** receivers keep `e-1` for 2 s so in-flight frames still open, then zeroize it.
- **Periodic:** an Update commit every 10 minutes or every 2^20 frames, whichever comes first, for
  post-compromise security.
- **Control messages:** commits and welcomes ride the existing reliable GroupBroadcast path, never
  the media relay (`docs/plans/topology-design.md` §5).

**Sender authentication.** SFrame proves only that "a member sent this", so a malicious member
could impersonate another member. The fix is to sign one object per group (MoQ) or each keyframe
(SFU) with the sender's ML-DSA-65 leaf key (`citadel_treekem/src/signing.rs:47`), covering the
hash chain of the frames since the last signature. A 3,309-byte signature roughly once a second is
affordable.

**Transport security under the payload:**
- The SFU leg is DTLS-SRTP or DTLS-SCTP, which is classical ECDHE: no post-quantum statement was
  found for Realtime.
- MoQ runs over QUIC TLS 1.3. Cloudflare's post-quantum key exchange covers its TLS hostnames, but
  MoQ is not listed (https://developers.cloudflare.com/ssl/post-quantum-cryptography/pqc-cloudflare-products/).
- Payload secrecy does not depend on either. Metadata does, and a harvest-now-decrypt-later
  attacker who records the leg learns the section 6 metadata later.

## 6. What the relay still learns, and the mitigations

| Leaks | Mitigation |
|---|---|
| Participant IP addresses and ports, join/leave times, durations | relay-only ICE (`create_relay_only_peer`, `wasm_rtc_host.rs:100`) via Cloudflare TURN hides addresses from peers but not from Cloudflare. That is inherent |
| Frame sizes and timing: who speaks when; video motion | constant-bitrate Opus with DTX off for calls marked sensitive; pad sealed objects to 64-byte buckets |
| RTP header extensions, notably **audio-level (RFC 6464), which leaks speaking volume** | strip `ssrc-audio-level`, `csrc-audio-level` and `abs-capture-time` from SDP in media-track mode. DataChannel mode has none |
| Track, channel and namespace names | random 128-bit names per epoch, never usernames or CIDs |
| Fan-out shape: how many subscribers, who subscribes to whom | inherent to any SFU or relay. State it in the privacy disclosure |
| The Cloudflare app/account that ties every session to Avarok | inherent |
| Keyframe and layer selection (media-track mode) | inherent to SFU forwarding. DataChannel mode hides it |

The SDP offer/answer passes through our tenant Worker, because the App Secret lives there. The
Worker sees codec lists and ICE candidates, which is the same exposure TURN minting has today.

## 7. The transport abstraction

**Principle:** call, stream and data logic above the seam stays identical. A transport moves sealed
bytes from one sender to a set of receivers. It never sees keys, member lists or plaintext.

### 7.1 Rust (pure core, `wasm32-unknown-unknown`)

```rust
/// Ciphertext only. Constructible solely by `StreamSealer::seal`; transports cannot forge one.
pub struct SealedObject { kid: u64, ctr: u64, bytes: Bytes }          // SFrame wire form

pub enum FanoutKind { Mesh, CfSfuData, CfSfuMedia, CfMoq, ServerFanout }

/// One leg (publish and/or subscribe) on one fan-out medium. Mirrors citadel-multipath's
/// `FrameLink` (link.rs:44), but addressed to a stream, not a peer.
pub trait FanoutLink {
    type Error: LinkError;
    async fn publish(&mut self, track: TrackId, obj: SealedObject) -> Result<(), Self::Error>;
    async fn recv(&mut self) -> Result<(TrackId, SealedObject), Self::Error>;
    fn health(&self) -> LinkHealth;                    // rtt, loss, queue, last_rx
    fn kind(&self) -> FanoutKind;
}

/// I/O seam (SBIO): implemented by the page in TS, like `RtcHost` (wasm_rtc_host.rs:94).
pub trait FanoutHost {
    fn open(&self, grant: FanoutGrant) -> LocalBoxFuture<'_, io::Result<Box<dyn FanoutLinkDyn>>>;
}
/// Minted by the server after it verifies membership, permission and quota. Carries an SFU session
/// or a MoQ relay URL+token, an expiry, and nothing secret about the group.
pub struct FanoutGrant { kind: FanoutKind, endpoint: Url, credential: Secret<String>, expires_at: u64 }
```

- **Selection** reuses `PathSelector` (`path_selector.rs:69`), with its hysteresis, dwell time and
  `PathSwitchConfig`, over a new `FanoutRoute` ranking. The driver is a fan-out sibling of
  `p2p_select_driver.rs` that ticks every 2 s.
- **Notifications:** `FanoutPathChangedNotification { stream_id, route, standby, rtt_ms }`
  mirrors `PeerPathChangedNotification` (`lib.rs:939`) and is routed by CID like every other
  notification.
- **Policy:** `PathPolicy` (`citadel_types/src/proto/path_policy.rs:138`) gains a `PathClass::Media`
  rule saying which fan-out kinds a tier allows. `billing/tiers.json` `paths` already gates media on
  the server relay per tier (:145-170).

### 7.2 TypeScript (the page)

```ts
export type FanoutKind = 'mesh' | 'cf-sfu-data' | 'cf-sfu-media' | 'cf-moq' | 'server-fanout';
declare const sealed: unique symbol;
export type SealedObject = Uint8Array & { readonly [sealed]: true };  // produced only by wasm

export interface FanoutLeg {
  readonly kind: FanoutKind;
  publish(track: TrackId, obj: SealedObject): void;          // fire-and-forget, like sendFrame
  onObject(cb: (track: TrackId, obj: SealedObject) => void): () => void;
  health(): LinkHealth;
  close(): Promise<void>;
}
```

`FanoutCallTransport` implements the existing `CallTransport` (`call-transport.ts:14-23`).
`sendFrame(peerCid, frame, repeat)` becomes "seal once, publish once" and ignores `peerCid`.
`sendSignal` keeps the reliable Citadel path. The call UI and state machine do not change.

### 7.3 Redundancy and failover

1. **Make-before-break**, mirroring `session_migrate.rs`. The selector opens the new leg, both legs
   carry traffic until the new one delivers objects, then the old one closes.
2. **Hot standby** (the default for calls). The primary leg carries everything. The standby leg
   carries audio plus a 1 Hz keep-alive, so an audio failover is gap-free. Video resumes at the next
   keyframe, which the receiver requests over the reliable signal path.
3. **Dual publish** (opt-in for live streams). Objects go out on two media, such as SFU + MoQ or
   SFU + mesh. Receivers drop duplicates by `(KID, CTR)`, which SFrame already makes unique per
   sender and epoch. Egress doubles, and it is metered as such.
4. **Floor:** if every Cloudflare medium fails, a call falls back to the mesh (participant count
   permitting) or to the Citadel server fan-out lane (`topology-design.md` §5). A stream degrades
   rather than drops.
5. **Credential expiry** is a planned move, not a failure. A new grant is minted at 80% of
   `expires_at`.

### 7.4 Who does what (the house rules)

- **Servers verify.** The tenant Worker checks membership, the `PathPolicy`, the tier and the quota,
  then mints a `FanoutGrant`: an SFU session via the App Secret, or a MoQ token. Coturn already works
  this way (`ice.mjs:43`). The Worker never derives or holds a media key.
- **Clients compute:** TreeKEM, key derivation, sealing, deduplication and path selection.
- **Post-quantum only:** ML-KEM-1024 key agreement and ML-DSA-65 sender signatures. AES-256-GCM is
  the symmetric layer. No classical signature or key agreement protects content.
- **wasm32-unknown-unknown only:** the sealer and the selector core are pure Rust with no WASI. The
  page supplies `RTCPeerConnection` and `WebTransport` through `FanoutHost`. Workers have no
  `RTCPeerConnection`, the same constraint the in-page agent already bridges
  (`citadel-internal-service/docs/IN-PAGE-AGENT.md`).
- **Metering:** SFU and MoQ egress go into `relay_quota_fields` as a new `fanout_bytes` counter. The
  Worker reconciles it from Cloudflare analytics, and overage bills at the existing 10¢/GB
  (`billing/tiers.json:171-192`), which is 2× list price.

## 8. Cost sketch

| Scenario | Egress | Cloudflare cost (after the 1,000 GB free) |
|---|---|---|
| A 1-hour all-hands: 1 presenter at 2.5 Mbit/s to 100 viewers | 2.5 Mbit/s × 3,600 s × 100 = **112.5 GB** | $5.63 |
| A 10-person video call for 1 hour at 1 Mbit/s each, everyone subscribing to everyone | 10 × 9 × 0.45 GB = **40.5 GB** | $2.03 |
| The same call as a mesh today | each sender uploads 9× its stream: not survivable on home uplinks, hence the cap | $0, but it does not work |

## 9. Recommendation and order

1. **S1:** SFrame-over-TreeKEM sealing in wasm, with negative-control tests that a transport given
   plaintext fails to compile, and that a removed member fails to open frames from the next epoch.
   This is needed whatever the transport.
2. **S2:** `FanoutHost` + `FanoutLink` + `FanoutCallTransport`, with `Mesh` as the first
   implementation, a behaviour-preserving refactor.
3. **S3:** a `CfSfuData` leg. Worker endpoints proxy `sessions/new` and `tracks/new` behind the
   membership check. Lift the caps to 25 video / 50 audio for the team and business tiers.
4. **S4:** a 1:many "live stream" mode on the same leg, plus hot standby and failover.
5. **S5:** a `CfMoq` leg behind a flag, once Cloudflare ships per-track auth or short-lived tokens,
   or one relay per stream proves viable. Re-evaluate at MoQ GA.
6. **S6:** `CfSfuMedia` (Encoded Transform) only if measurements show the DataChannel mode's lack of
   SFU-side bandwidth adaptation hurts.

**Could not verify:** MoQ object/track/connection limits and the relay-count limit; MoQ's GA date; iOS
WebTransport datagrams; an official SFU browser matrix; the SFU DataChannel message-size limit;
moq.dev against the draft-18 relay; Cloudflare support for MoQ secure objects; post-quantum key
exchange on MoQ and Realtime legs.

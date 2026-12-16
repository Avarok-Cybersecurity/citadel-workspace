# Loopback WebTransport wire contract v1 (agent <-> page)

Endpoint: https://127.0.0.1:<port>/citadel-agent/v1   (UDP, same number as the agent's --bind port)
  - when the system refuses that UDP port (PermissionDenied: a Windows excluded range; AddrInUse),
    the agent takes the first it is granted of six fixed others, whatever its --bind port:
    22345, 32345, 42345, 17345, 37345, 47345, in that order (one source:
    citadel-workspace-internal-service/wt-fallback-ports.json; why these, wt_port.rs).
    The TCP port does not move: a refused TCP port stops the agent. The link names the UDP port
    actually bound. A hosted page's connect-src admits its agent origin and exactly these six
    on 127.0.0.1; the page dials a fallback port only when the link, or the hashes it stored
    from an announcement, name that port (it never probes the list).
  - agent refuses any other path (404), any authority other than 127.0.0.1:<port> (403),
    a missing/null/unlisted Origin (403). Exact origin allowlist (the agent's --allowed-origins).
Page: new WebTransport(url, { serverCertificateHashes: hashes.map(h => ({ algorithm: 'sha-256', value: hexToBytes(h) })) })
  - await wt.ready, then wt.createBidirectionalStream() ONCE = the control stream.
  - Agent ignores/refuses any further bidi stream.
Frame codec (both directions, control stream AND announcement stream):
  u32 big-endian length N (1 ..= 67_108_864), then N bytes UTF-8.
  Control stream payload = InternalServicePayload JSON, byte-identical to today's ws text frames.
Announcements: right after accepting the session the agent opens ONE unidirectional stream to the
  page and writes frames of JSON {"v":1,"hashes":["<64 lowercase hex>", ...]}:
  hashes[0] = SHA-256 of the DER of the certificate being served now; hashes[1] = its successor
  (always present once the agent has started). Sent once at session start, and again whenever the
  set changes (at each switch). Pages store both.
Hash text form: 64 lowercase hex chars. Fragment: #wt=<port>.<64 hex>  (may be one '&'-separated
  part of a longer fragment; strip only that part).
Agent files (data dir, 0700 dir / 0600 files): <data_dir>/loopback-wt/{current.pem,next.pem,link}
  link = "<UDP port bound>.<hex of served cert>\n" -- read by the menu-bar app (macOS) and the launcher's
  --open-workspaces action (Linux) to build #wt=; .pem files carry a "# starts-unix:" header.
Schedule: each certificate has a start S; validity is S - 1h .. S - 1h + 13d23h (under 14 days).
  The successor is minted at once (with the first certificate and at every switch) with
  S_next = S_current + 10d, so it is future-dated; the agent switches at S_current + 10d. A page
  holding the pair from any moment still holds the served hash for >= 10 days (up to 20).
TCP 127.0.0.1:<port> (same number):
  - native path: plain ws for the menu-bar app; 403 for any request carrying an Origin, or with
    browser markers (Sec-Fetch-*, a Mozilla/ UA) and none; Host must be 127.0.0.1/localhost/[::1]:<port>.
  - legacy bridge: a connection opening with a TLS ClientHello (first byte 0x16) is
    wss://local.avarok.net:<port>, unchanged frames, for agents/UIs up to 0.15.22; removable.

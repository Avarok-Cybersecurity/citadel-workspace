# In-page agent: evidence

The design is [IN-PAGE-AGENT.md](IN-PAGE-AGENT.md).

## Runs (2026-12-03, macOS, Playwright 1.59.1)

No Docker, no tilt, all on loopback, on ports this lane owns:

```
cargo run -p citadel-internal-service-wasm-agent --example e2e_server -- 127.0.0.1:25641 127.0.0.1:25642
node e2e/stun.mjs 25645 25646 25647                      # STUN answers for the browsers' ICE
e2e/assemble.sh <root> <agent-pkg> <client-pkg>          # static page + pkgs + compiled transport
node e2e/serve.mjs <root> 18751
# for wss://: a throwaway certificate in the run's temp dir, and a TLS edge in front of the ws port
SPKI=$(e2e/make-cert.sh <tmp> citadel-e2e.test); node e2e/tls-edge.mjs 25643 25642 <tmp>/cert.pem <tmp>/key.pem
PLAYWRIGHT_FROM=<dir with playwright>/package.json node e2e/run.mjs http://127.0.0.1:18751 <server> <engine> \
  --webrtc page_host|none --expect direct|relay --certificate required|self_signed_accepted \
  --stun 127.0.0.1:25645,127.0.0.1:25646,127.0.0.1:25647 [--resolve citadel-e2e.test --trust-spki $SPKI] \
  [--blackhole none|from-start|after-direct]
```

`run.mjs` opens two pages, each with its own worker agent and WASM client bound through the
production `WorkerAgentTransport`: register and connect both, PeerRegister, PeerConnect, a message
each way, then it waits (60 s bound) for both sides to report the expected path, sends a message
each way again, and checks the page-held data channels' message counters. `--blackhole` makes
both pages' data channels drop every send while staying open (test-only, in `page.js`): from the
start, or once the path is direct, after which it sends a message each way into the blackhole,
waits for both sides to report `server_relay`, sends again, and requires exactly four messages
on each side (none lost, none twice).

| Run | Result |
|-----|--------|
| Chromium, `page_host`, `ip:port`, expect direct | pass: both sides `["server_relay","direct"]` +0.5 s after connect; bob's page channels received 12 messages |
| WebKit, same | pass in 10 of 11 runs; the first run after a build failed with "the page did not answer within 45s" (not reproduced since) |
| Chromium, `wss://citadel-e2e.test:25643/`, `required`, name mapped by `--host-resolver-rules`, cert trusted by SPKI | pass, path direct; the TLS edge saw SNI `citadel-e2e.test` |
| WebKit, `wss://localhost:25644/`, `required`, `ignoreHTTPSErrors` (WebKit has no SPKI trust) | pass, path direct |
| With the probe gate: Chromium and WebKit, `page_host`, expect direct | pass in 4 of 4 runs each; direct about 2 s after connect (one probe round trip) |
| `--blackhole after-direct`, Chromium and WebKit | pass: direct, then ProbeTimeout demotion about 9.4 s into the blackhole; "re-sent 2 unacknowledged message(s)" on each side; paths `server_relay, direct, server_relay`; 4 messages each side |
| `--blackhole from-start --expect relay`, Chromium and WebKit | pass: "no probe ... came back within 10s; closing it"; the attempt reports ServerRelay; never direct; 0 bytes on the channels; every message arrives |

Negative controls:

| Control | Result |
|---------|--------|
| `--webrtc none --expect direct` (bridge off), Chromium and WebKit | fail: "never went direct ... stayed server_relay"; agent logs "this node has no WebRTC host" |
| `--webrtc none --expect relay` | pass: messages flow, 0 data channel messages |
| page host's `send` dropped in the served copy (before the probe gate) | fail: path reported direct, then "no MessageNotification" (bytes lost). This is now the `--blackhole` positive test above |
| demotion removed (the `fall_back_to_server_relay` call in `wasm_direct_probe.rs`), `--blackhole after-direct` | fail: "no MessageNotification ... within 90000 ms" (the message sent into the blackhole is lost) |
| promotion ungated (the probe loop skipped), `--blackhole from-start --expect relay` | fail: "expected the relay, but a path went direct" |
| wss without trusting the cert (Chromium; WebKit without `ignoreHTTPSErrors`) | fail: RegisterFailure "WebSocket error"; the TLS edge logs "alert certificate unknown" |
| `ws://` under `required` | fail: "requires a verified TLS certificate, and the server offered none" |

Each mutated control was built into its own package, served (checked by comparing the served
wasm with the good build), run, and the source restored and compared byte for byte.

# 9. The compile flag

One cargo feature, `vpn`, off by default everywhere. With it off, no VPN logic and no VPN
dependency is compiled. CI proves both states.

## 9.1 What "off" means, exactly

| With the feature off, absent | With the feature off, still present |
|---|---|
| tun-rs and everything it brings | the header's VPN `cmd_aux` value, as a number nothing handles |
| the pure crate and `citadel_sdk::vpn` | the tunnel frame's VPN channel value |
| `read`, `exec`, `get_from_os`, `get_vpn_packets` | the `Vpn` class bit |
| the drop check's setting and every handler | the setting id and its two capability bits |
| the helper program and its client | the shapes of four agent messages, one greeting field, one permission |
| the exit's rule renderer | |
| the sending of a volunteer's word on VPN relay | the word's message shape, read and never sent |

The right-hand column is vocabulary, not code: numbers and message shapes that a build with the
feature and a build without it must agree on to talk to each other. A build without the feature
that receives a VPN-tagged packet drops it, because nothing takes that `cmd_aux` value; that is the
`off` role, by construction. Its `Hello` never lists the setting, and as a volunteer it never says
whether it relays VPN, which every reader takes as off ([08](08-relay-and-paths.md), section 8.2).

Two changes in this plan are **not** behind the flag, because they are not VPN-specific: `Hello`
may be sent again, and the lane on client-server connections. Both are gated by protocol version,
as every such change is.

## 9.2 Wiring

```mermaid
flowchart TB
  subgraph sdk["citadel-protocol (its own workspace and lock)"]
    types["citadel_types / citadel_negotiation<br/>vocabulary only"]
    pure["new: the pure crate<br/>(optional dependency)"]
    tun["new: the tun-rs crate<br/>(optional, native only)"]
    proto["citadel_proto: feature vpn<br/>tag, demux, drop check"]
    sdkc["citadel_sdk: feature vpn<br/>read, exec"]
    proto --> sdkc
    pure --> sdkc
    tun --> sdkc
  end
  subgraph agent["citadel-internal-service (its own workspace and lock)"]
    kernel["agent kernel: feature vpn<br/>handlers, settings, helper client"]
    helper["new: the helper program"]
  end
  subgraph root["root workspace"]
    bin["citadel-workspace-internal-service:<br/>vpn forwards to the kernel"]
    srv["citadel-workspace-server-kernel:<br/>vpn = advertise; exec when native"]
  end
  wasm["deploy/tenant-worker:<br/>vpn = advertise only"]
  sdkc --> kernel --> bin
  sdkc --> srv --> wasm
```

- Each feature forwards to the one below it, the way `webrtc` and `self-update` do today
  (`citadel-protocol/citadel_sdk/Cargo.toml`, `citadel-workspace-internal-service/Cargo.toml`).
- The tun-rs crate is declared only for non-WebAssembly targets, the way quinn is in
  `citadel-protocol/citadel_wire/Cargo.toml`.
- The helper is its own binary in the agent's workspace. Only packaging builds it.
- The identity crate gains a `vpn` feature for the one signing purpose the list needs; the kernel
  and the agent turn it on with their own.

**WebAssembly.** The pure crate and the drop check build for `wasm32-unknown-unknown` with the
feature on. `get_from_os` does not exist there. So the in-page agent can relay and can be a
controller's stand-in that says "no device here"; the hosted server can advertise and can never
exec. A compile check on wasm32 with `vpn` on holds this.

**Who turns it on.** Release builds of the agent, in `.github/actions/build-agent/action.yml`,
beside `self-update`, once phase 1's gates pass. The hosted server's build, for advertising,
once its list is refreshed by something its host really fires ([16](16-phasing.md)). A
developer's plain `cargo build` has it off.

## 9.3 The UI

- **Run time first.** The agent's greeting gains one field saying what its VPN support is: absent
  (built without it), `NoDevice` (in-page), `NeedsHelper`, or `Ready`. The section reads that.
  This is the truthful gate: one hosted page serves agents of every build.
- **Build time too.** A `define` constant beside `__BUILD_SEQ__` in
  `citadel-workspaces/vite.config.ts`. With it false, the VPN section, its route and its chunk are
  not in the bundle. A check builds that way and searches the output for the section's marker.
- The section is its own lazy chunk either way, so it costs the first paint nothing.

## 9.4 CI proves both

| Check | Off | On |
|---|---|---|
| clippy and tests, each of the three workspaces | default legs, as today | a `vpn` leg per workspace |
| the dependency graph | fails if tun-rs or the pure crate appears | they appear |
| a marker string compiled into the VPN code | a scan of the release artefact must **not** find it | the scan must find it |
| wasm32 builds | as today | compile check with `vpn` |
| the UI bundle | no VPN marker with the constant false | present |
| the consumer gate on Rust 1.89 | as today | one leg with `vpn`, to learn tun-rs's real floor |
| Linux, macOS, Windows builds of the helper | not built | built |

The marker scan follows the one that already keeps test surfaces out of releases
(`citadel-protocol/citadel_proto/src/constants.rs`, `.github/workflows/release-agent.yml`). Each
check gets a negative control: turn the feature on in an "off" leg and watch it fail.

## 9.5 Supply chain

- **tun-rs** enters the lock at 2.8.21, without an `=` pin, under the 14-day age gate. It brings
  `nix` 0.32 (already in the SDK's lock), `windows-sys` 0.101, `libloading`, `winreg`,
  `route_manager` and a few small crates. `cargo deny` covers them through `deny.toml`; Apache-2.0
  is already allowed.
- **Every lock that reaches the SDK by path moves in the same commit.** There are 25 lock files in
  the tree; the ones that resolve the SDK are listed by a script, not from memory.
- **Wintun** is not a crate. Its DLL is a vendored file with its digest pinned in a release
  record, the way `deploy/turn/wt-edge-release.json` pins the edge. The build verifies the
  vendor's signature; the service verifies the digest again before loading. Its licence text ships
  in the third-party notices.
- **No unsafe in `citadel_proto`.** It forbids it today; the tun-rs crate is where descriptor
  adoption lives, and it is small enough to review line by line.

## 9.6 Toolchains

- The SDK and the new SDK crates build with 1.100.0, the workspace's pin.
- The agent's workspace and the helper use the toolchain CI's action selects for it today.
- Only rustup's proxies on `PATH`: a toolchain's own `bin/` overrides the pins and makes committed
  artefacts differ from CI's.

## 9.7 Docs that must move with the code

- `citadel-internal-service/REQUESTS.md` and `RESPONSES.md` gain the four messages.
- `docs/WASM_SYNC.md` applies: the agent's types change, so the committed WebAssembly packages
  are rebuilt in the same change.
- This folder's files name planned modules without paths, because the doc-reference gate refuses a
  path that does not exist yet.

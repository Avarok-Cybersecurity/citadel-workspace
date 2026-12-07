## Programming Principles

**IMPORTANT: Use the `programming-principles` skill when debugging or writing new code.**

The skill provides guidance on:
- **Structure-Driven Development (SDD)** - For complex features with multiple implementations
- **Checkpoint-Based Debugging (CBD)** - For systematic debugging of non-trivial runtime issues
- **Separation of Business logic and I/O (SBIO)** - Critical for minimizing test mocks and maximizing production code test coverage

To invoke: Use the Skill tool with command `programming-principles`.

## Strict TypeScript Policy

**All TypeScript code uses strict type checking.** Enforced in CI.

### Required tsconfig Settings
```json
{
  "compilerOptions": {
    "strict": true,
    "strictNullChecks": true,
    "noImplicitAny": true
  }
}
```

### CID Type Rules
- CID canonical type is `bigint`
- Convert to string **ONLY** when necessary:
  - React JSX display: `{cid.toString()}`
  - React keys: `key={cid.toString()}`
  - Debug logging
- **NEVER** use string CIDs in:
  - Function parameters
  - Interface definitions
  - Map/Set keys
  - Serialization boundaries

### Serialization
- **P2P wire format**: CBOR (cbor-x) - native BigInt support
- **Browser storage**: IndexedDB (Structured Clone handles BigInt natively)
- **NO** JSON.stringify for data containing BigInt
- **NO** bigIntReviver/bigIntReplacer workarounds

### Async Storage
All browser storage is async via IndexedDB:
```typescript
// ✅ CORRECT - Use await
const session = await connectionManager.getTabSelectedSession();
const user = await getSelectedUser();

// ❌ WRONG - Synchronous access (no longer works)
const session = connectionManager.getTabSelectedSession();  // Returns Promise!
```

### Type Guidelines
- Avoid `any` - use `unknown` with type guards
- All function parameters must have explicit types
- Null/undefined must be explicitly handled
- ESLint `no-floating-promises` is enabled - always await or assign to `const _ =` for intentional fire-and-forget

## Repository Structure & Git Submodules

This repository uses **nested git submodules** for the agent (`citadel-internal-service`, with `intersession-layer-messaging` inside it). The UI, `citadel-workspaces/`, is an ordinary directory: it was the separate `citadel-workspace-ui` repository (now archived) until it was folded in with its history. Understanding the hierarchy is critical for the merge/commit process.

### Dependency Hierarchy

```mermaid
graph TB
    subgraph main["citadel-workspace (main repo)"]
        CWC["citadel-workspace-client-ts<br/>(directory in main repo)"]

        subgraph sub_cw["citadel-workspaces (directory in main repo)"]
            UI["React UI Application"]
            UI -->|"imports"| CWC
        end

        subgraph sub_cis["📦 citadel-internal-service (git submodule)"]
            TSC["typescript-client<br/>(WASM bindings + types)"]
            RUST_CIS["Rust Internal Service"]

            subgraph sub_ilm["📦 intersession-layer-messaging<br/>(nested git submodule)"]
                ILM["P2P Messaging Layer"]
            end

            RUST_CIS --> ILM
        end

        CWC -->|"imports"| TSC
    end

    style main fill:#e8f4f8,stroke:#0077b6
    style sub_cw fill:#fff3cd,stroke:#ffc107
    style sub_cis fill:#fff3cd,stroke:#ffc107
    style sub_ilm fill:#ffcccb,stroke:#dc3545
```

### Submodule URLs

| Submodule | Path | Remote URL |
|-----------|------|------------|
| citadel-internal-service | `citadel-internal-service/` | https://github.com/Avarok-Cybersecurity/citadel-internal-service |
| intersession-layer-messaging | `citadel-internal-service/intersession-layer-messaging/` | https://github.com/Avarok-Cybersecurity/intersession-layer-messaging |

### Commit/Merge Order (Bottom-Up)

**CRITICAL**: When making changes across multiple repos, you MUST commit and push in dependency order (innermost first):

1. **intersession-layer-messaging** (if changed)
   - Innermost nested submodule
   - Commit → Push → Update parent's submodule reference

2. **citadel-internal-service** (if changed)
   - Contains typescript-client and Rust services
   - Commit (including submodule pointer update if #1 changed) → Push

3. **citadel-workspace** (main repo - LAST)
   - UI changes (`citadel-workspaces/`) are ordinary commits here
   - Update the `citadel-internal-service` pointer if it changed
   - Commit → Push

### Example Workflow

```bash
# 1. If intersession-layer-messaging changed
cd citadel-internal-service/intersession-layer-messaging
git add . && git commit -m "Fix: ..." && git push

# 2. Update citadel-internal-service
cd ..
git add intersession-layer-messaging  # Update submodule pointer
git add -A && git commit -m "Update: ..." && git push

# 3. Update main repo (LAST); UI edits under citadel-workspaces/ are part of this commit
cd ..
git add citadel-internal-service citadel-workspaces/src/...  # pointer + UI paths, explicitly
git commit -m "Sync submodules" && git push
```

### CI Build Order

The CI pipeline builds TypeScript dependencies in this order:
1. `citadel-internal-service/typescript-client` (WASM types)
2. `citadel-workspace-client-ts` (depends on #1)
3. Then typecheck runs on `citadel-workspaces` and `integration-tests`

## Development Notes

- When testing/debugging, keep in mind that this is a tilt project with everything already running. Use tilt logs <service-name>, where service-name can be anything defined in the docker-compose.yml file and/or the Tiltfile: ui, internal-service, server.
- You can use tilt trigger <service-name> to reload a service.
- Be mindful of hot reloading and what services have it enabled.
- When services like internal-service or server are reloaded (since they have in-memory backends for ephemerality to make testing easier), any accounts created on one will be lost on reload.
- Both services will need to reload whenever there are edits to either code base.
- The UI runs IN the docker container, with HMR (see the `ui` service in docker-compose.yml and the Tiltfile). An earlier revision of this file said the opposite.
- If an error or issue occurs, NEVER skip to the next step or do a workaround. Fix it always.
- Rust toolchains are pinned per crate by `rust-toolchain.toml`. The SDK uses
  1.100.0, while the workspace codec, `apps/first-party/*`, `apps/sdk-fixtures`
  and `crates/photo-decode` use 1.99.0. Keep only the rustup proxies
  (`~/.cargo/bin`) on PATH and leave `RUSTUP_TOOLCHAIN` unset. Putting a
  toolchain's `bin/` on PATH overrides the pins, so committed artefacts no
  longer match CI's `--check`.

## Backend/Internal Service Changes - CRITICAL

**⚠️ ALWAYS run the `sync-executor` agent after making ANY backend changes and BEFORE UI testing.**

When you edit code in:
- `citadel-internal-service/` (session management, request handlers, connection logic)
- `citadel-workspace-server-kernel/` (workspace protocol, domain management)
- `citadel-workspace-types/` (type definitions, protocol structures)
- `citadel-workspace-client-ts/` (TypeScript client bindings)
- Any Rust backend crates

**You MUST run the sync-executor agent to:**
1. Rebuild WASM clients (`tilt trigger sync-wasm-client`)
2. **Rebuild server container** (`tilt trigger server`) - compiles Rust code in citadel-workspace-server-kernel
3. **Rebuild internal-service container** (`tilt trigger internal-service`) - compiles Rust code in citadel-internal-service
4. Sync UI (`tilt trigger ui`)

**Sync Executor Workflow:**
```
tilt trigger sync-wasm-client → tilt trigger server → tilt trigger internal-service → tilt trigger ui
```

**CRITICAL**: The sync-executor MUST trigger rebuilds, not just check logs. Each step runs `tilt trigger <service>` to recompile and restart:
- Changes to `citadel-workspace-server-kernel/` require `tilt trigger server`
- Changes to `citadel-internal-service/` require `tilt trigger internal-service`
- Changes to `citadel-workspace-types/` require ALL of the above (shared types)

The agent polls services every 10s, waiting for the line each service logs
when it is up:
- internal-service: `Citadel client established`
- server: `Creating AsyncWorkspaceServerKernel`

These are the lines the **release** binaries emit. The containers run
`/usr/local/bin/<binary>`, never `cargo run`, so there is no
``Running `target/debug/...` `` line to wait for -- an earlier revision of this
file named those, and both steps timed out at five minutes on every healthy
rebuild.

Timeout: 5 minutes per service. Errors captured to `./logs/sync-error-[timestamp].log`

**Example workflow:**
```
1. Edit Rust code in citadel-internal-service/src/kernel/requests/connect.rs
2. Run sync-executor agent (DO NOT test UI yet!)
3. Wait for "SUCCESS" confirmation from agent
4. Verify services restarted via logs if needed
5. THEN run UI tests or manual testing
```

**Failure to sync will result in:**
- Stale WASM bindings causing runtime errors
- Type mismatches between backend and frontend
- Session/connection issues
- "Session Already Connected" errors (if session management changes weren't synced)
- Undefined function errors in browser console

## Updating citadel-sdk Dependencies - CRITICAL

**⚠️ The sync-executor agent only RESTARTS containers - it does NOT rebuild Docker images.**

When you update `citadel-sdk` dependencies via `cargo update citadel_sdk`, you MUST force a Docker rebuild:

```bash
# 1. Update dependencies in both workspaces
cargo update citadel_sdk
cd citadel-internal-service && cargo update citadel_sdk && cd ..

# 2. Force Docker rebuild (REQUIRED - sync-executor won't do this!)
docker compose down
docker compose build --no-cache internal-service server
docker compose up -d

# 3. Verify the new SDK version is being used
docker compose logs internal-service | grep -E "citadel-protocol.*#[a-f0-9]+" | head -1
# Should show the new commit hash (e.g., #3493f51b)
```

**Why this matters:**
- Docker containers cache the compiled Rust binaries
- `sync-executor` only triggers `docker compose restart`, not `build`
- Without `--no-cache`, Docker may reuse cached layers with old SDK
- Symptoms of stale SDK: rekey timeouts, P2P connection hangs, protocol errors

## Available Agents

Use these agents to automate complex workflows. Call them via the Task tool with appropriate subagent_type.

| Agent | When to Use | Purpose | Notes |
|-------|-------------|---------|-------|
| **sync-executor** | **IMMEDIATELY after ANY backend code changes** | Rebuilds WASM clients, syncs TypeScript bindings, restarts services | **MANDATORY before UI testing** |
| **create-account** | Testing account creation flow | Creates new account via UI, handles workspace initialization | Username: `testuser{timestamp}`, Password: `test12345` |
| **logout-account** | Testing logout flow | Logs out current account via UI dropdown | Requires active session |
| **login-account** | Testing login flow | Logs in with existing credentials | Use after create-account or logout-account |
| **multi-user-agent** | Testing multi-workspace functionality | Creates 3 accounts, verifies OrphanSessionsNavbar, tests workspace switching | Comprehensive integration test for Slack-like multi-workspace support |
| **workspace-developer** | Complex workspace feature development | Develops/debugs workspace features, works with multi-layered protocol stack | Use for workspace/office/room CRUD, member management |
| **general-purpose** | Complex multi-step research/implementation | Searches codebase, implements features, handles complex tasks | Fallback for tasks not matching specialized agents |
| **Explore** | Codebase exploration and search | Quickly finds files by patterns, searches code for keywords | Use "quick", "medium", or "very thorough" |

## UI Testing with Playwright Agents

The following agents are available for UI testing workflows (defined in `.claude/agents/`):

### create-account Agent
- Creates new accounts via UI using Playwright MCP
- Navigates to http://localhost:5291/ (Vite dev server; was 5173 prior to the port change in `docker/ui/Dockerfile`) and follows account creation flow
- Handles workspace initialization for first user
- Username format: `testuser{timestamp}`
- Default password: `test12345`

### logout-account Agent
- Logs out current account via UI dropdown menu
- Requires account to be logged in first
- Redirects user to index page after logout

### login-account Agent
- Logs in existing accounts via UI
- Uses credentials from account creation
- Verifies successful workspace loading

### multi-user-agent Agent
- **Purpose:** Comprehensive integration test for multi-workspace functionality (Slack-like)
- **Creates:** 3 test accounts (user1, user2, user3) with timestamped usernames
- **Verifies:**
  - OrphanSessionsNavbar displays all 3 active sessions
  - Workspace initialization (first user only)
  - Subsequent users skip initialization modal
- **Tests:**
  - Workspace switching from landing page to each user
  - Bidirectional switching between all users (6 total switches)
  - ClaimSession protocol functionality
  - MessageNotification routing after session claim
  - Workspace data loading (GetWorkspace, ListOffices)
  - Toast notifications show correct usernames
- **Screenshots:** Takes 13 screenshots at critical verification points
- **Logs:** Checks server and internal-service logs for errors
- **Success Criteria:**
  - All 3 accounts created
  - All workspace switches succeed
  - No "Session Already Connected" errors
  - Workspace data loads without timeouts
- **Use Case:** Run this agent after implementing/fixing multi-workspace features to verify end-to-end functionality

### Testing Account Lifecycle
When testing account operations, use these agents in sequence:
1. `create-account` - Creates and logs in a new user
2. `logout-account` - Logs out the current user
3. `login-account` - Logs back in with existing credentials
4. `multi-user-agent` - Comprehensive multi-workspace integration test

Note: Agents include error checking (`checkForErrors()`) and screen scanning (`scanScreen()`) at critical steps to ensure workflow reliability.

### Multi-Tab Testing (Single Browser)

**IMPORTANT**: The system uses **ONE WebSocket per browser** (not per tab, not per user).

**Testing Multiple Users - Correct Approach:**
```
1. Open Tab 1 → Create/login testuser1
2. Open Tab 2 → Create/login testuser2
3. Both tabs share the same WebSocket connection
4. Both sessions managed by the same internal service connection
5. P2P messaging works between tabs in the same browser
```

**Architecture:**
- **One browser = One WebSocket = One leader tab**
- Leader tab elected via BroadcastChannel/localStorage
- Follower tabs receive updates via broadcast from leader
- All sessions across all tabs coordinated through single WebSocket

**Why This Matters for Testing:**
- ✅ **DO**: Test multiple users in same browser with multiple tabs
- ❌ **DON'T**: Open incognito/separate browsers thinking you need separate connections
- The single-browser, multi-tab approach is the designed testing method
- P2P registration between Tab1↔Tab2 works normally via the shared WebSocket

**Message Flow Example:**
```
Tab 1 (testuser1) sends P2P message
  → Leader tab (if not Tab1, broadcasts to leader)
  → WebSocket → Internal Service
  → Routes to testuser2 session
  → WebSocket → Leader tab
  → Leader broadcasts to all tabs
  → Tab 2 (testuser2) receives message
```

See [ARCHITECTURE.md § Multi-Tab Coordination](./ARCHITECTURE.md#multi-tab-coordination) for detailed implementation.

## WASM Client Development

- When editing the wasm client code in any of the crates, consult ./docs/WASM_SYNC.md and consider using ./sync-wasm-clients.sh to potentially automate the building process.
- Review and understand both the narrative documentation in docs/WASM_SYNC.md and the automation script for comprehensive WASM client development and synchronization workflows.
- Be prepared to manually follow the step-by-step process for building and syncing WASM clients if the automation script does not fully meet your needs.
- **CRITICAL**: After any WASM changes, run the `sync-executor` agent to ensure bindings are updated.

## System Architecture

For comprehensive architecture documentation, see [ARCHITECTURE.md](./ARCHITECTURE.md).

### Quick Architecture Overview

```mermaid
graph TD
    UI[UI Layer<br/>React/TypeScript] --> WASM[WASM Client Layer<br/>WebSocket]
    WASM --> IS[Internal Service<br/>citadel-internal-service<br/>Port 12345]
    WASM --> WS[Workspace Server<br/>citadel-workspace-server-kernel<br/>Port 12349]

    IS --> |Citadel Protocol| SDK[Citadel SDK]
    WS --> |Persistence| Storage[(In-Memory + File)]

    IS -.P2P Direct.-> IS

    subgraph "Protocol Layers"
        ISR[Layer 1: InternalServiceRequest<br/>Connect, Register, PeerRegister]
        WP[Layer 2: WorkspaceProtocol<br/>Workspace/Office/Room CRUD]
        MP[Layer 3: MessageProtocol<br/>P2P Chat Messages]
    end

    ISR --> WP
    WP --> MP

    style ISR fill:#e1f5ff
    style WP fill:#fff4e1
    style MP fill:#f0e1ff
```

### Protocol Decision Tree

**Use InternalServiceRequest (Direct) for:**
- Authentication: `Connect`, `Register`, `Disconnect`
- P2P Setup: `PeerRegister`, `PeerConnect`, `PeerDisconnect`
- Session Management: `ConnectionManagement` (SetConnectionOrphan, ClaimSession)

**Use WorkspaceProtocol (Inscribed in Message) for:**
- Workspace CRUD: `CreateWorkspace`, `GetWorkspace`, `UpdateWorkspace`
- The tree: `CreateNode`, `GetNode`, `UpdateNode`, `DeleteNode`, `MoveNode`,
  `ListNodes`, `GetTreeStructure`
- Member Management: `AddMember`, `UpdateMemberRole`, `ListMembers`

> The hierarchy is **nodes**, not offices and rooms. An earlier revision of this
> file listed `CreateOffice` / `ListOffices` / `CreateRoom` / `ListRooms`; those
> names appear nowhere in `citadel-workspace-types`, and code written against
> them does not compile. "Office" and "room" survive as node *types* and in the
> UI, not as protocol operations.

**P2P chat is two layers, not three.** The UI builds a `P2PCommand`, encodes it
with CBOR, and hands it to the messenger; ILM wraps that in a `WireWrapper`
(bincode) and sends it as an ordinary `InternalServiceRequest::Message`. There
is no `WorkspaceProtocol` layer in a chat message.

```
InternalServiceRequest::Message {
  cid, peer_cid, security_level,
  message: <bincode WireWrapper { <CBOR P2PCommand> }>
}
```

### Username Propagation in P2P

**IMPORTANT**: Usernames in P2P registration are automatically provided by the Citadel SDK's account manager.

- `PeerRegister` command does **NOT** require a `username` parameter
- Citadel SDK's `PostRegister` event provides `inviter_username` and `invitee_username`
- Internal service passes through as `peer_username` in responses
- **Frontend must read `peer_username` field (NOT `username`)**

**Common Bug**:
```typescript
// ❌ WRONG - Field doesn't exist
const name = message.PeerRegisterNotification.username;  // undefined

// ✅ CORRECT - Read the actual field name
const name = message.PeerRegisterNotification.peer_username;
```

**If you see username errors:**
1. Check TypeScript bindings match Rust struct fields
2. Verify `peer_username` (not `username`) is used in event handlers
3. Regenerate TypeScript bindings if needed

## CID (Client ID) Lifecycle - CRITICAL

**CID is PERMANENT per account.** Once assigned during C2S (Client-to-Server) registration, it NEVER changes. This is a fundamental concept that affects session management, P2P messaging, and multi-tab coordination.

### CID Behavior by Operation

| Operation | CID Behavior |
|-----------|-------------|
| **Register** (new account) | NEW CID assigned |
| **Login** (credentials) | SAME CID preserved |
| **ClaimSession** (orphan) | SAME CID preserved |
| **C2S disconnect + reconnect** | SAME CID preserved |
| **TCP drop with orphan** | SAME CID, session persists |

### Key Implications

1. **P2P Registration Persists**: Peer relationships are stored by CID pairs. After disconnect/reconnect, the same P2P registrations exist on the server.

2. **ILM (Intersession Layer Messaging)**: Messages are queued by recipient CID. Since CID doesn't change, offline messages are delivered to the same CID when user reconnects.

3. **Multi-Tab Testing**: All tabs share ONE WebSocket and ONE ILM. Session filtering by `notification.cid === currentCid` is REQUIRED to route messages to the correct tab. **Never process messages where CID doesn't match** - that would cause the wrong tab to handle them.

4. **"Peer Already Registered" is NOT an Error**: When local state is stale after reconnection, attempting to register an already-registered peer is normal. Treat this as success, not failure.

### Common Misconceptions

❌ **WRONG**: "Login gives a new CID"
✅ **CORRECT**: Login preserves the same CID from registration

❌ **WRONG**: "Offline messages won't be delivered because CID changed"
✅ **CORRECT**: CID doesn't change, so offline messages ARE delivered to the same CID

❌ **WRONG**: "Process messages even if notification.cid doesn't match (for offline delivery)"
✅ **CORRECT**: CID doesn't change, so notification.cid WILL match. If it doesn't, the message is for a different session/tab.

## Protocol Architecture

The Citadel workspace system uses a layered protocol architecture where WorkspaceProtocol is a subprotocol inscribed within InternalServiceRequest messages:

### InternalServiceRequest Layer (Base Transport)
- Handles core connectivity: Connect, Register, Disconnect requests
- P2P operations: openP2PConnection, sendP2PMessage via WASM client
- Message transport: Carries subprotocols via Message variant

### WorkspaceProtocol Layer (Application Subprotocol)
- Inscribed within InternalServiceRequest::Message { peer_cid, message_contents }
- Contains serialized WorkspaceProtocolPayload (Request/Response)
- Operations: Workspace/Office/Room CRUD, Member management
- Server processes WorkspaceProtocolRequests, peers exchange WorkspaceProtocol messages

### P2P Messaging Architecture

P2P chat is TWO layers, not three — see the fuller note earlier in this file.

1. `InternalServiceRequest::Message` carries the bytes between peers.
2. A CBOR-encoded `P2PCommand` is those bytes.

> An earlier revision of this section described a third layer, a
> `WorkspaceProtocol::Message` envelope inscribed between the two. The send path
> has no such wrapper: `lib/p2p/message-send-operations.ts` serialises the
> command and hands it straight to `sendP2PMessageReliable`. Adding the envelope
> makes the receiver's `cborDecode` throw — a mismatch that has already cost one
> live-document integration test, as `src/types/p2p-commands.ts` records.

### Key Points
- Authentication (Connect/Register/Disconnect) uses direct InternalService requests
- All workspace operations go through WorkspaceProtocol inscribed in InternalService::Message
- P2P messaging requires proper WASM bindings for send_p2p_message
- Domain permissions inherit: Workspace → Office → Room

## P2P Message Flow: Complete Causal Chain

This documents the full code path when Alice sends a P2P message to Bob. Understanding this flow is critical for debugging message delivery issues.

**Key Architecture Note**: The Internal Service (`citadel-internal-service`) is a **local agent** running on localhost that manages Citadel Protocol connections for local applications. It is NOT a remote server - each user runs their own Internal Service locally.

### Outbound Path (Alice Sends)

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 1: UI INPUT (Alice's Browser)                                         │
├─────────────────────────────────────────────────────────────────────────────┤
│ P2PChat.tsx:558 handleSendMessage()                                         │
│   → p2p-messenger-manager.ts:1029 sendMessage()                             │
│   → p2p-messenger-manager.ts:1580 sendP2PCommand()  [cbor-x serialize]      │
│   → websocket-service.ts:909 sendP2PMessageReliable()                       │
│     (If follower tab: proxies via InstanceChannel to leader)                │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 2: WASM CLIENT LAYER (Browser)                                        │
├─────────────────────────────────────────────────────────────────────────────┤
│ lib.rs:690 send_p2p_message_reliable()                                      │
│   → messenger/mod.rs:849 MessengerTx::send_message_to_with_security_level() │
│   → messenger/mod.rs:891 send_message_to_ism()  [ILM handles reliability]   │
│   → messenger/mod.rs:564 WireWrapper::Message serialization                 │
│   → messenger/mod.rs:586 InternalServiceRequest::Message                    │
│   → WebSocket sink.send() → Internal Service                                │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                              [WebSocket to localhost:12345]
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 3: ALICE'S INTERNAL SERVICE (Local Agent)                             │
├─────────────────────────────────────────────────────────────────────────────┤
│ requests/message.rs:11 handle()                                             │
│   → Lookup Alice's connection in server_connection_map                      │
│   → Find P2P peer sink for Bob in conn.peers[bob_cid]                       │
│   → message.rs:64 sink_guard.send(message)                                  │
│   → Citadel SDK encrypts with double-ratchet                                │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                      [Citadel Protocol P2P Channel - TCP/UDP]
                      [Encrypted end-to-end between Alice ↔ Bob]
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 4: BOB'S INTERNAL SERVICE (Local Agent)                               │
├─────────────────────────────────────────────────────────────────────────────┤
│ peer_channel_created.rs:75 stream.next()  [P2P read stream]                 │
│   → Citadel SDK decrypts message                                            │
│   → peer_channel_created.rs:78 Creates MessageNotification {                │
│       cid: bob_session_cid,      // RECIPIENT's CID                         │
│       peer_cid: alice_cid,       // SENDER's CID                            │
│       message: decrypted_bytes                                              │
│     }                                                                       │
│   → peer_channel_created.rs:97 entry.send(notification) → WebSocket         │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                              [WebSocket to Bob's Browser]
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 5: WASM CLIENT LAYER (Bob's Browser)                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│ messenger/mod.rs:341 MessageNotification received                           │
│   → messenger/mod.rs:346 WireWrapper deserialization                        │
│   → messenger/mod.rs:376 Forward to JavaScript via channel                  │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 6: MULTI-TAB ROUTING (Bob's Browser)                                  │
├─────────────────────────────────────────────────────────────────────────────┤
│ instance-inbound-router.ts:132 routeMessage()                               │
│   → CRITICAL: Routes by CID field, NOT request_id                           │
│   → instance-inbound-router.ts:248 CID_ROUTED_NOTIFICATIONS includes        │
│     'MessageNotification' - ensures routing by notification.cid             │
│   → If Bob's tab is leader: processLocalMessage()                           │
│   → If Bob's tab is follower: forwards via BroadcastChannel                 │
└─────────────────────────────────────────────────────────────────────────────┘
                                      │
                                      ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ PHASE 7: MESSAGE PROCESSING (Bob's Tab)                                     │
├─────────────────────────────────────────────────────────────────────────────┤
│ p2p-messenger-manager.ts:432 handleWebSocketMessage()                       │
│   → Verifies notification.cid matches Bob's current session CID             │
│   → cbor-x decodes P2PCommand                                               │
│   → addMessage() to conversation cache (IndexedDB)                          │
│   → Event emission: 'p2p:message-received'                                  │
│   → P2PChat.tsx re-renders with new message                                 │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Network Boundaries

| Boundary | Technology | What Crosses |
|----------|------------|--------------|
| Browser → Internal Service | WebSocket (localhost:12345) | InternalServiceRequest::Message |
| Alice's IS → Bob's IS | Citadel P2P Channel (TCP/UDP) | Encrypted message bytes |
| Internal Service → Browser | WebSocket | MessageNotification |
| Leader Tab → Follower Tab | BroadcastChannel | Serialized message |

### Critical Routing Fix

Some notifications carry the RECIPIENT in `cid` while `request_id` belongs to the
SENDER. Routing those by request_id delivers them to whichever tab issued the
original request — so with two sessions in one browser, one session receives the
other's messages, files or call media.

The set lives in `citadel-workspaces/src/lib/multi-instance/routing-rules.ts`
(not in the router itself). **Read it there.** No count or list is repeated
here, deliberately: an earlier revision of this file named three members, a
later one said "eight entries" and enumerated three categories — and by then
the set held ten, the additions being a peer-group message and a send failure,
neither of which fits any category the prose offered. Both revisions were
written by someone warning the reader not to trust a copy.

A fixture-coverage test requires every member of that set to have a shape fixture,
so adding one cannot silently skip the extraction tests.

## Citadel SDK Reconnection Behavior

Understanding SDK reconnection patterns is critical for debugging session/P2P issues. This knowledge comes from the SDK reconnection test suite (`citadel_sdk/tests/reconnection_*.rs`).

### Managed links (production default)

Every node built here uses `LinkManagerMode::production()` (managed links);
`every_node_built_here_has_managed_links.rs` fails if a builder uses Legacy.
Under managed links the protocol heals a dropped C2S link itself:

- While healing, the page sees only `SupervisorNotification`
  (`retrying: ServerLink`, `state: Degraded`), not a disconnect.
- `ServerConnectionLost` arrives only once the heal gives up or the server refuses.
- "Is the server link down?" is decided in exactly one place,
  `citadel-workspaces/src/lib/reconnect/server-link.ts`, which reads the same
  retry store as the R1 retry row. UI that keys off `ServerConnectionLost`
  alone will never see an outage that heals.
- A graceful session stop (in the SDK) first sends what was already accepted,
  within a short deadline, then closes the connection cleanly instead of
  resetting it. Anything that cannot leave is reported back to the sender as
  rejected before shutdown, so a message either arrives or is reported.

### Connection Lifecycle

```
Register → Connect → rekey() → [use connection] → disconnect() → reconnect → rekey() → [use connection]
```

**Key APIs:**
- `remote.register_with_defaults(addr, username, full_name, password)` - One-time account creation
- `remote.connect_with_defaults(AuthenticationRequest::credentialed(username, password))` - Login (can reconnect)
- `conn.disconnect()` - Graceful C2S disconnect
- `conn.rekey()` - Rotate encryption keys (should work across reconnections)

### P2P Lifecycle

```
C2S Connect → propose_target(cid, peer_username) → register_to_peer() → connect_to_peer() → rekey() → [messaging]
```

**Critical: P2P uses usernames, NOT CIDs or UUIDs:**
```rust
// ✅ CORRECT - Use peer's username
let peer_handle = conn.propose_target(my_cid, "peer_username".to_string()).await?;

// ❌ WRONG - Using UUID or CID won't work
let peer_handle = conn.propose_target(my_cid, peer_uuid).await?;  // Fails!
```

**P2P Reconnection after C2S disconnect:**
```rust
// After C2S reconnect, use find_target (already registered)
let peer_handle = conn.find_target(conn.cid, peer_username).await?;
let p2p = peer_handle.connect_to_peer().await?;
```

### Disconnect Signal Types

Since SDK v0.13.1 the two arrive as **different events**, so there is nothing to
discriminate:

| Event | Meaning |
|-------|---------|
| `NodeResult::Disconnect` with `conn_type: Some(ClientConnectionType::Server \| Extended)` | C2S disconnect |
| `NodeResult::PeerEvent` carrying `PeerSignal::Disconnect` | P2P disconnect |

`Disconnect` carries `conn_type`, not `v_conn_type`, and `ClientConnectionType`
has only `Server` and `Extended`.

> An earlier revision of this file described one event discriminated by
> `v_conn_type` on `LocalGroupPeer` / `ExternalGroupPeer`; that handler does not
> compile. The service's own `kernel/responses/disconnect.rs` module doc has
> said the correct thing all along.

**Example handler**, matching `kernel/responses/disconnect.rs` and
`kernel/responses/peer_event.rs`:
```rust
match event {
    // C2S. `conn_type`, and `ClientConnectionType` has only Server and Extended.
    NodeResult::Disconnect(Disconnect { conn_type, .. }) => {
        // the server connection ended
    }
    // P2P is a DIFFERENT EVENT, not a discriminant on this one.
    NodeResult::PeerEvent(PeerEvent { event: PeerSignal::Disconnect { .. }, .. }) => {
        // a peer connection ended
    }
    _ => {}
}
```

> The block that stood here was the `v_conn_type` handler the paragraph above
> retracts — printed under the heading "Example handler:" immediately beneath
> the note saying it does not compile. A retraction a reader can see next to the
> thing it retracts is worse than no retraction: it reads as a scoped
> correction, and the code underneath it reads as the corrected version.

### Reconnection Scenarios (from SDK tests)

| Scenario | What Happens | P2P Impact |
|----------|--------------|------------|
| C2S disconnect + reconnect | Same CID preserved, rekey works | P2P must reconnect via `find_target` |
| P2P disconnect (C2S active) | C2S stays connected | Other peer receives `NodeResult::PeerEvent` carrying `PeerSignal::Disconnect` |
| One peer C2S disconnects | Other peer receives P2P disconnect signal | P2P auto-terminated when C2S drops |
| Both peers C2S disconnect | Both must reconnect C2S first | Then reconnect P2P via `find_target` |

### Rekey Behavior

- **C2S rekey:** `conn.rekey().await?` - Rotates encryption keys with server
- **P2P rekey:** `p2p.remote.rekey().await?` - Rotates encryption keys with peer
- **After reconnect:** Rekey should work normally (version tracking reset on session init)
- **Version mismatch fix:** SDK's `on_session_init()` now properly resets `latest_usable_version` and `declared_next_version`

### Synchronization for P2P Tests

When testing P2P with multiple clients, use `wait_for_peers()` to ensure both are ready:

```rust
// Both peers must complete C2S setup before P2P operations
wait_for_peers().await;

// NOW safe to do P2P registration
let peer_handle = conn.propose_target(cid, peer_username).await?;
```

### Common Issues

| Symptom | Cause | Fix |
|---------|-------|-----|
| "CID is not registered locally" | Using UUID instead of username for P2P | Use `peer_username` string |
| P2P connect hangs | Missing `wait_for_peers()` synchronization | Add barrier before P2P ops |
| Ratchet version mismatch | Stale version counters after reconnect | SDK fix: `replace_toolset_and_reset()` |
| Double disconnect signals | Counting both `NodeResult::Disconnect` and `PeerEvent::Disconnect` | Only count `NodeResult::Disconnect` |

## Session Management & Resource Cleanup

### Session Lifecycle

Sessions live in `server_connection_map` (`HashMap<u64, Connection>`) in
`citadel-internal-service`.

**Creation**: `requests/connect.rs`, after successful authentication.

**A TCP drop NEVER removes a session.** `kernel/ext.rs` preserves every session
regardless of orphan-mode setting, so a page refresh, a navigation or a closed
tab leaves the session intact and reconnectable. The `orphan_sessions` map is no
longer consulted for cleanup decisions at all.

A session is removed in these places, and only these:

1. **The user signed out** — `requests/peer/disconnect.rs` (Disconnect, the
   current session).
2. **The user signed out a Previous Session** — DisconnectOrphan in
   `requests/connection_management.rs`, single and bulk; the single-session
   branch checks `may_disconnect` first.
3. **The account is gone** — Deregister (`requests/deregister.rs`), removed only
   once the protocol has confirmed it.
4. **The reconnect gave up** — `reconnect/report.rs::fail`, after a server drop
   the agent could not recover: the server refused the session (e.g. "CID not
   registered to this node"), it gave no answer for 10 minutes
   (`give_up_after`), or it still held the dropped session past its hold window
   (`server_holds_session_for`). The UI is sent `ServerReconnectFailed` and then
   `DisconnectNotification`, and the give-up is recorded in `GetSessions`'
   `signed_out` list until that account signs in again, so a UI that was closed
   at the time can still say so.
5. **ClaimSession finds no SDK session** — `requests/connection_management_claim_sdk.rs`
   drops the entry of a session the SDK no longer holds. Skipped while the agent
   is reconnecting it, since a reconnecting session has no SDK session by design.
6. **Connect replaces a stale entry** — `requests/connect.rs` (`ReplaceStale`), for
   a session with this username that the SDK no longer holds.

5 and 6 end nothing: the session had already ended, and they discard the
bookkeeping. An SDK-reported C2S drop removes a session only if it was already
`Ending` (a Disconnect or Deregister in progress); otherwise it starts the
reconnect, and only 4 can end that.

`scripts/check-session-removals-are-documented.mjs` holds exactly these six
files, each with its reason, and fails in both directions: a removal anywhere
else, a listed file that removes nothing, or a listed file this section does not
name. It follows the map's write guard to whatever local it is bound to, which
is how the give-up removes. A seventh path is a change to the session lifecycle
and has to be argued for there and here.

> Two paths that were listed here were not paths. `requests/get_sessions.rs`
> once reconciled the map against the SDK's view; every branch of that filter
> returned false, so the cleanup never ran, and the query whose result it used
> was discarded. Both are gone. And until round 633, `kernel/mod.rs` deleted
> every session a localhost connection owned whenever a response failed to send
> — the ordinary case of a tab navigating between a request and its response.
> That one was real, and it was the reason the gate exists.

### One session, several windows (agent)

A session is attached to an ordered set of localhost connections
(`kernel/session_subscribers.rs`), not one owner. Every session notification
reaches every attached connection; a request's own response reaches only the
connection that sent it. A dropped connection detaches only itself. Joining a
live session from another browser or the PWA is `ConnectionManagement::AttachSession`
with the password or a token a password attach returned. A live `Connect` still
takes the session over (older UIs), and the displaced windows get
`SessionRoleNotification { role: Detached }`. Plan and phases:
`docs/plans/multi-window-sessions.md`.

With agent 0.8.6 the agent also **hosts each account's ILM and is the only
writer of its conversations**, so every window -- tabs of several browsers,
the PWA -- is an equal subscriber:

- The agent's greeting (`ServiceConnectionAccepted.agent_ilm`) says it can.
  The leader declares `DeclareCapabilities { agent_ilm: true }` before
  reporting its socket up; followers ask the leader
  (`citadel-workspaces/src/lib/agent-conversations/capabilities.ts`). An older
  agent is never declared to, and the browser ILM and page store stay in use.
- A hosted account's window opens no browser ILM, sends `SendReliable`, reads
  the store with `ConversationPage`/`ConversationList`, and asks for each
  compound action (`ConversationSend`, `ConversationEdit`, `ConversationReact`, `ConversationMarkRead`, ...). What
  changed comes back to every window as a `ConversationEvent`
  (`agent-conversations/conversation-events.ts`); never write the
  `msgs_with_peer_*` keys yourself -- the agent refuses it.
- "**Open here too**" (`components/OpenHereToo.tsx`) is how a second browser
  joins: `AttachSession` with the password or a passkey, and the token it
  earns sealed in IndexedDB under a non-extractable key, so that browser joins
  silently next time (`lib/sessions/join-token.ts`).
- A page from before 0.8.6 is refused by a hosted account: "This page is older
  than your Citadel agent. Reload it to continue." That is the migration
  guard working, not a bug.
- Native notifications come from the agent (`kernel/notices`), not the page:
  Citadel Agent.app subscribes with the launch token it passed the agent in
  `CITADEL_NOTICE_TOKEN`. A terminal-run agent raises none. Previews default to
  the sender only, per account. Design: `docs/plans/multi-window-mw6-notifications.md`.

### Connecting when a session already exists

`connect.rs` does NOT delete the old session. It looks up any session with the
same username, asks the SDK whether that session is still active, and:

- **active** → returns `SessionAlreadyActive` and leaves everything alone. The
  frontend is expected to claim the existing session rather than authenticate
  again. This is what prevents the ratchet reset that a ClaimSession racing a
  second Connect used to cause.
- **not active in the SDK** → removes the stale map entry and proceeds, with a
  200ms pause for the protocol layer to settle.

### Debugging session issues

- `SessionAlreadyActive` in `tilt logs internal-service` is normal, not an
  error: it means the frontend should claim, not reconnect.
- A session surviving a browser close is intended behaviour.
- Check `server_connection_map` size via the `GetSessions` response.

> There is **no** `impl Drop for Connection`, and no exponential-backoff retry in
> the connect path. Earlier revisions of this document described both; neither
> exists in the tree. Cleanup is explicit, in the six places listed above.

## Common Debugging Workflows

### Backend Changes Not Reflecting
1. Run `sync-executor` agent
2. Check `tilt logs internal-service` and `tilt logs server` for errors
3. Verify WASM client rebuild completed
4. Check browser console for type errors

### Session/Connection Issues
1. Check `tilt logs internal-service` for "Session Already Connected" or disconnect messages
2. Look for Connection Drop logs with cleanup counts
3. Verify orphan mode status if reconnection is expected
4. Check `server_connection_map` size in GetSessions response

### UI Not Updating
1. Verify backend services are running: `tilt logs server`
2. Check WebSocket connection status in browser DevTools
3. Look for protocol-level errors in `tilt logs internal-service`
4. Verify TypeScript bindings are up-to-date (run `sync-executor`)

### Test Failures After Backend Changes
1. **First**, run `sync-executor` agent
2. Wait for services to fully restart (check logs)
3. Re-run tests
4. If still failing, check for breaking changes in protocol types
- Architecture Insight: The key is to have both tabs open simultaneously with their respective users, rather than switching sessions via
  ClaimSession (which orphans the previous session).
- The internal service IS designed to multiplex multiple sessions over one WebSocket. Add to memory
- Architecture Context:
 - Internal service acts as a smart proxy/multiplexer
 - One WebSocket from frontend → internal service → multiple Citadel protocol connections
 - Multiple sessions (user1, user2, user3) SHOULD share one WebSocket
 - Sessions persist in server_connection_map across reconnections (orphan mode enabled)
- Testing plan for p2p:
     ☐ Create user1 account in Tab 1
     ☐ Create user2 account in Tab 2
     ☐ Create user3 account in Tab 3
     ☐ P2P register user1 ↔ user2
     ☐ P2P register user1 ↔ user3
     ☐ P2P register user2 ↔ user3
     ☐ Test messaging user1 → user2
     ☐ Test messaging user2 → user1
     ☐ Test messaging user1 → user3
     ☐ Test messaging user3 → user1
     ☐ Test messaging user2 → user3
     ☐ Test messaging user3 → user2
     ☐ Document UX issues and errors
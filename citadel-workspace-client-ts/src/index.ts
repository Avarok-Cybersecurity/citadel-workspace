// Re-export the WASM client
// From the client's narrow entry points, not its barrel: re-exporting the barrel would put every
// agent transport (worker, WebRTC, standby, handover) in the graph of whatever imports this package.
export { InternalServiceWasmClient } from 'citadel-internal-service-wasm-client/client';
export type { CompressionHint, WasmClientConfig, WasmModule } from 'citadel-internal-service-wasm-client/client';
export * from 'citadel-internal-service-wasm-client/types';
export { isResponseType, isRequestType, isVariant } from 'citadel-internal-service-wasm-client/type-guards';
export type { DiscriminatorOf, ResponseType, RequestType } from 'citadel-internal-service-wasm-client/type-guards';

// Export workspace-specific types
export * from './types/workspace-types.js';

// Export workspace client wrapper
export { WorkspaceClient } from './WorkspaceClient.js';
export type { WorkspaceClientConfig } from './WorkspaceClient.js';

// The workspace protocol codec (Rust, over citadel-workspace-types): every path that reads or
// writes workspace protocol bytes uses it, so a payload is checked and u64 fields are exact.
export {
  decodeWorkspacePayload,
  encodeWorkspacePayload,
  encodeWorkspaceRequest,
  loadWorkspaceCodec,
  loadWorkspaceCodecFrom,
  WORKSPACE_CODEC_WASM_URL,
} from './workspace-codec.js';

// Export auth module
export { WorkspaceAuth } from './auth.js';
export type { AuthSession } from './auth.js';

// Export session management
export { WorkspaceSessionManager } from './session.js';
export type { SessionConfig, WorkspaceSessionInfo } from './session.js';

// NOTE: CitadelClient is Node.js-only (uses 'ws' package) and should NOT be exported
// for browser environments. Use InternalServiceWasmClient instead.
// To use CitadelClient in Node.js, import directly: import { CitadelClient } from './CitadelClient'

// Export the WASM-based client for browser environments
export { InternalServiceWasmClient } from './InternalServiceWasmClient.js';
export { loadWasmModule } from './wasm-module.js';
export { createAgentTransport } from './transport/agent-transport.js';
export { createLoopbackTransport } from './transport/loopback-websocket.js';
export { createLoopbackWebTransport, openBrowserWebTransport } from './transport/loopback-webtransport.js';
export type { LoopbackWebTransportConfig, OpenWebTransport, WtSession } from './transport/loopback-webtransport.js';
export { createWorkerTransport } from './transport/worker-agent.js';
export { browserNetworkSignals } from './transport/network-signals.js';
export type { NetworkHintReason, NetworkSignals, NetworkSignalSurfaces } from './transport/network-signals.js';
export { AgentLeaseHeldError, AgentStoreHeldError } from './transport/agent-errors.js';
export { StandbyAgent } from './transport/standby-agent.js';
export { createInPageAgent, NoDurableAgentStoreError, IN_PAGE_STORE_LOCK_WAIT_MS } from './transport/in-page-agent.js';
export type { InPageAgent, InPageAgentSettings } from './transport/in-page-agent.js';
export type { AgentLivenessPolicy } from './transport/agent-liveness.js';
export {
    exportAccountRecords,
    exportKeptSessions,
    importAccountRecords,
    writerLease,
    leaseLapsesInMs,
    followAfterGiving,
    handOverToInstalledAgent,
    lendsNothing,
    mirrorInstalledAgent,
    HandoverRefusedError,
} from './transport/handover.js';
export { bringAccountsBack, goOnWithoutTheBrowsers } from './transport/handover-return.js';
export type { BroughtBack } from './transport/handover-return.js';
export { showingAccounts } from './transport/account-proof.js';
export type { ProofSteps } from './transport/account-proof.js';
export type { HandoverPort, HandOverSteps, HandedOver, Mirrored, PageValuesTaken } from './transport/handover.js';
export { moveKeptFiles } from './transport/kept-files.js';
export type { KeptFileLeft, KeptFilesMove, KeptFilesMoved } from './transport/kept-files.js';
export { keptConversations, moveKeptMessages } from './transport/kept-messages.js';
export type { KeptConversationLeft, KeptMessagesMove, KeptMessagesMoved } from './transport/kept-messages.js';
export { startMirroring } from './transport/mirror-schedule.js';
export type { MirrorResult, MirrorSchedule, MirrorTimer, Mirroring } from './transport/mirror-schedule.js';
export { agentStoreExists, probeAgentStore, requestPersistentStorage, storagePersistence } from './transport/agent-store.js';
export type { StoragePersistence, StorageProbeSurface, PersistenceSurface, IndexedDbSurface } from './transport/agent-store.js';
export type {
    AgentTransport,
    AgentTransportConfig,
    AgentTransportKind,
    AgentFramePort,
    AgentStoreChoice,
    InPageAgentConfig,
    WasmTransportBindings,
    WorkerLike,
    WorkerTransportConfig,
} from './transport/agent-transport.js';
export type {
    WasmClientConfig,
    WasmModule,
    ConnectOptions as WasmConnectOptions,
    RegisterOptions as WasmRegisterOptions,
    MessageOptions as WasmMessageOptions,
    CompressionHint
} from './InternalServiceWasmClient.js';

// Export all types
export * from './types/index.js';

// Export type-safe discriminated union narrowing helpers
export { isResponseType, isRequestType, isVariant } from './type-guards.js';
export type { DiscriminatorOf, ResponseType, RequestType } from './type-guards.js';

// Re-export as default for convenience
export { InternalServiceWasmClient as default } from './InternalServiceWasmClient.js';

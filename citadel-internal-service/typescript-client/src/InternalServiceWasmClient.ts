// UUID implementation removed - using simple implementation below

// Import the main generated types from ts-rs
import type { InternalServiceRequest } from './types/InternalServiceRequest';
import type { InternalServiceResponse } from './types/InternalServiceResponse';
import type { ConnectSuccess } from './types/ConnectSuccess';
import type { RegisterSuccess } from './types/RegisterSuccess';
import type { ConfigCommand } from './types/ConfigCommand';
import type { ConnectionManagementSuccess } from './types/ConnectionManagementSuccess';
import type { ConnectionManagementFailure } from './types/ConnectionManagementFailure';
import { isResponseType } from './type-guards.js';
import { loadWasmModule } from './wasm-module.js';
import { initFailure, wrapError } from './errors.js';
import type { AgentTransport, WasmTransportBindings } from './transport/agent-transport.js';

// WASM module will be loaded dynamically

/**
 * What a reliable P2P payload is, so the agent's ILM can decide whether to
 * compress it (`SendReliable { compression_hint }`). "json", "text" and
 * "yjs-update" are compressed toward a peer that supports it; "opaque" and
 * "cbor-command" are sent as they are. The agent refuses any other string.
 * Omit it and nothing is compressed.
 */
export type CompressionHint = 'opaque' | 'text' | 'json' | 'yjs-update' | 'cbor-command';

// Type definitions for WASM functions (based on our WASM implementation)
// WASM-BOUNDARY: next_message/send_p2p_message/send_direct_to_internal_service use `any`
// because wasm-bindgen generates untyped JS bindings. Typed wrappers in this class contain
// the `any` at the boundary (sendDirectToInternalService, nextMessage, etc.)
export interface WasmModule extends WasmTransportBindings {
    open_p2p_connection(cid: string): Promise<void>;
    next_message(): Promise<any>;
    send_p2p_message(cid: string, message: any): Promise<void>;
    send_direct_to_internal_service(message: any): Promise<void>;
    close_connection(): Promise<void>;
    /** ML-DSA-65 app signature check (citadel-app-signature); needs no connection. */
    verify_app_signature(publicKeyHex: string, appId: string, version: string, manifestSha256Hex: string, wasmSha256Hex: string, signature: Uint8Array): boolean;
    get_version(): string;
    /** The wire types this client was built from (citadel-internal-service-types TYPES_HASH). */
    types_hash(): string;
    is_initialized(): boolean;
}

export interface WasmClientConfig {
    /** How the page reaches its agent: loopback WebSocket or in-page worker (required, no default). */
    transport: AgentTransport;
    messageHandler?: (message: InternalServiceResponse) => void;
    errorHandler?: (error: Error) => void;
    /** Called when the message loop dies and cannot be recovered */
    messageLoopDiedHandler?: (error: Error, canRecover: boolean) => void;
    timeout?: number;
}

// TS-PATTERN: Extract<> requires `any` for discriminated union variant matching —
// `unknown` doesn't work because Extract requires the match type to be assignable.
type ConnectRequestFields = Extract<InternalServiceRequest, { Connect: any }>['Connect'];
type RegisterRequestFields = Extract<InternalServiceRequest, { Register: any }>['Register'];
type MessageRequestFields = Extract<InternalServiceRequest, { Message: any }>['Message'];

// User-facing types (exactly the same as bindgen types)
export type ConnectOptions = ConnectRequestFields;
export type RegisterOptions = RegisterRequestFields;
export type MessageOptions = MessageRequestFields;

// Each client needs its own WASM module instance since WASM uses global state
// that can only handle one connection at a time

export class InternalServiceWasmClient {
    protected wasmModule: WasmModule | null = null;
    private config: WasmClientConfig;
    private isConnected = false;
    private currentCid: string | null = null;
    private p2pConnections = new Set<string>();
    private messageHandler?: (message: InternalServiceResponse) => void;
    private errorHandler?: (error: Error) => void;
    /** Additional subscribers, which do not displace `errorHandler`. */
    private errorListeners: Array<(error: Error) => void> = [];
    private messageLoopDiedHandler?: (error: Error, canRecover: boolean) => void;
    private initializationComplete = false;
    // Flag to signal message processing loop to stop (set when WebSocket dies)
    private shouldStopProcessing = false;
    // Flag to prevent multiple message processing loops
    private messageProcessingStarted = false;
    // Auto-recovery tracking
    private consecutiveStreamErrors = 0;
    private recoveryAttempts = 0;
    private isRecovering = false;
    private static readonly MAX_CONSECUTIVE_ERRORS = 5;
    private static readonly MAX_RECOVERY_ATTEMPTS = 3;
    private static readonly RECOVERY_BASE_DELAY_MS = 1000;

    constructor(config: WasmClientConfig) {
        this.config = config;
        this.messageHandler = config.messageHandler;
        this.errorHandler = config.errorHandler;
        this.messageLoopDiedHandler = config.messageLoopDiedHandler;
    }

    /**
     * Signal the message processing loop to stop.
     * Called when WebSocket connection dies or panic occurs.
     */
    public stopMessageProcessing(): void {
        console.log('[InternalServiceWasmClient] Stopping message processing');
        this.shouldStopProcessing = true;
        this.initializationComplete = false;
        // Reset flag so message processing can restart on reconnection
        this.messageProcessingStarted = false;
    }

    /**
     * Initialize the WASM client and connect to the WebSocket
     */
    async init(): Promise<void> {
        try {
            console.log(`Initializing WASM client over the ${this.config.transport.kind} transport`);

            // Reset stop flag and recovery tracking for new connection
            this.shouldStopProcessing = false;
            this.consecutiveStreamErrors = 0;
            this.recoveryAttempts = 0;
            this.isRecovering = false;

            // Load the shared WASM module
            const wasmModule = await loadWasmModule();
            this.wasmModule = wasmModule;

            console.log('Connecting to the agent...');
            await this.config.transport.connect(this.wasmModule);
            console.log('Connected to the agent');

            // Start background message processing
            this.startMessageProcessing();

            // Mark initialization as complete
            this.initializationComplete = true;

            console.log(`WASM client initialized successfully. Version: ${this.getVersion()}`);
        } catch (error) {
            console.error('WASM client initialization failed:', error);
            const err = initFailure(error);
            this.handleError(err);
            throw err;
        }
    }

    /**
     * Connect to the Citadel service
     */
    async connect(options: ConnectOptions): Promise<ConnectSuccess> {
        this.ensureInitialized();

        const connectRequest: InternalServiceRequest = {
            Connect: options
        };

        await this.wasmModule!.send_direct_to_internal_service(connectRequest);

        // Wait for ConnectSuccess response
        return this.waitForResponse<ConnectSuccess>('ConnectSuccess');
    }

    async restart_ws_connection(): Promise<void> {
        //
        await this.config.transport.reconnect(this.wasmModule!);
        this.startMessageProcessing();
        this.initializationComplete = true;
    }

    /**
     * Register a new user with the Citadel service
     */
    async register(options: RegisterOptions): Promise<RegisterSuccess> {
        this.ensureInitialized();

        const registerRequest: InternalServiceRequest = {
            Register: options
        };

        console.log('InternalServiceWasmClient.register - sending request:', JSON.stringify(registerRequest, null, 2));

        // For registration with connect_after_register=false, we need to handle this differently
        // The response might come before the connection closes
        const responsePromise = this.waitForResponse<RegisterSuccess>('RegisterSuccess', 5000);

        await this.wasmModule!.send_direct_to_internal_service(registerRequest);

        return responsePromise;
    }

    /**
     * Open a P2P connection to another peer
     */
    async openP2PConnection(peerCid: string): Promise<void> {
        this.ensureInitialized();

        await this.wasmModule!.open_p2p_connection(peerCid);
        this.p2pConnections.add(peerCid);
    }

    /**
     * Send a message to a peer via P2P connection
     */
    async sendP2PMessage(options: MessageOptions): Promise<void> {
        this.ensureInitialized();

        if (!this.currentCid) {
            throw new Error('Not connected to Citadel service. Call connect() first.');
        }

        const peerCidStr = options.peer_cid?.toString();
        if (!peerCidStr || !this.p2pConnections.has(peerCidStr)) {
            throw new Error(`No P2P connection to peer ${peerCidStr}. Call openP2PConnection() first.`);
        }

        const messageRequest: InternalServiceRequest = {
            Message: options
        };

        await this.wasmModule!.send_p2p_message(peerCidStr, messageRequest);
    }

    /**
     * Send a direct message to the internal service
     */
    async sendDirectToInternalService(request: InternalServiceRequest): Promise<void> {
        this.ensureInitialized();
        await this.wasmModule!.send_direct_to_internal_service(request);
    }

    /**
     * Get the next message from the service (for manual message processing)
     */
    async nextMessage(): Promise<InternalServiceResponse> {
        this.ensureInitialized();
        return await this.wasmModule!.next_message();
    }

    /**
     * Close the connection and clean up resources
     */
    async close(): Promise<void> {
        if (this.wasmModule) {
            await this.wasmModule.close_connection();
        }
        await this.config.transport.close();

        this.isConnected = false;
        this.currentCid = null;
        this.p2pConnections.clear();
        this.wasmModule = null;
        this.initializationComplete = false;
    }

    /**
     * Get the WASM client version
     */
    getVersion(): string {
        return this.wasmModule?.get_version() || 'Unknown';
    }

    /**
     * The identity of the wire types this client was built from. Compared with the agent
     * greeting's `types_hash`: unequal means the page and the agent are out of step.
     * Throws before init, rather than answer with a value no agent could match.
     */
    typesHash(): string {
        if (!this.wasmModule) throw new Error('The WASM client is not initialized');
        return this.wasmModule.types_hash();
    }

    /**
     * Check if the client is initialized
     */
    isInitialized(): boolean {
        return this.wasmModule?.is_initialized() || false;
    }

    /**
     * Get the current CID
     */
    getCurrentCid(): string | null {
        return this.currentCid;
    }

    /**
     * Get the list of active P2P connections
     */
    getP2PConnections(): string[] {
        return Array.from(this.p2pConnections);
    }

    /**
     * Set a message handler for incoming messages
     */
    setMessageHandler(handler: (message: InternalServiceResponse) => void): void {
        this.messageHandler = handler;
    }

    /**
     * Set an error handler for errors
     */
    setErrorHandler(handler: (error: Error) => void): void {
        this.errorHandler = handler;
    }

    /**
     * Subscribe to errors WITHOUT displacing anyone else's handler.
     *
     * `setErrorHandler` overwrites the single slot, and the session manager
     * called it in its constructor — so every caller who passed `errorHandler`
     * in the config had it silently discarded before their first error. The
     * running app passes one. Additional subscribers use this instead, and the
     * returned function removes them.
     */
    addErrorListener(listener: (error: Error) => void): () => void {
        this.errorListeners.push(listener);
        return () => {
            this.errorListeners = this.errorListeners.filter((l) => l !== listener);
        };
    }

    /**
     * Set a handler for message loop death events
     * @param handler Called with (error, canRecover) - canRecover is true if recovery succeeded
     */
    setMessageLoopDiedHandler(handler: (error: Error, canRecover: boolean) => void): void {
        this.messageLoopDiedHandler = handler;
    }

    /**
     * Check if recovery is currently in progress
     */
    isRecoveringConnection(): boolean {
        return this.isRecovering;
    }

    // Private methods

    private startMessageProcessing(): void {
        // Prevent multiple message processing loops
        if (this.messageProcessingStarted) {
            console.warn("[InternalServiceWasmClient] Message processing already started, skipping");
            return;
        }

        this.messageProcessingStarted = true;
        // Start a background task to process messages
        this.processMessages();
    }

    private async processMessages(): Promise<void> {
        try {
            while (this.wasmModule && this.isInitialized() && !this.shouldStopProcessing) {
                try {
                    // Await next_message directly - WASM will block until a message arrives
                    // or the stream closes. No timeout needed as stream closure is the
                    // proper way to detect WebSocket death.
                    const message = await this.wasmModule.next_message();

                    // Reset consecutive error counter on successful message
                    this.consecutiveStreamErrors = 0;

                    // Delivered BEFORE the stop flag is honoured, deliberately.
                    //
                    // This message has already been taken off the Rust channel and
                    // serialized -- it exists nowhere else. Breaking here dropped it on
                    // the floor, and `stopMessageProcessing()` is called on every
                    // teardown and reconnect, so the race is routine rather than
                    // exotic. Handing it to the handler and THEN exiting loses
                    // nothing; the loop still stops on the same tick.
                    this.handleMessage(message);

                    // Check stop flag after the in-hand message is safe
                    if (this.shouldStopProcessing) {
                        console.log('[ILM] [InternalServiceWasmClient] Stop flag set, exiting message loop after delivering the in-flight message');
                        break;
                    }
                } catch (error) {
                    // Check stop flag - if set, exit gracefully
                    if (this.shouldStopProcessing) {
                        console.log('[InternalServiceWasmClient] Stop flag set during error, exiting message loop');
                        break;
                    }

                    // Handle specific errors
                    const errorStr = error?.toString() || '';
                    if (errorStr.includes('Stream closed')) {
                        console.log('[InternalServiceWasmClient] Stream closed, attempting recovery...');
                        const recovered = await this.attemptRecovery('Stream closed');
                        if (!recovered) {
                            break;
                        }
                        continue;
                    }

                    // "already being called" - track consecutive errors and attempt recovery
                    if (errorStr.includes('already being called')) {
                        this.consecutiveStreamErrors++;
                        console.warn(`[InternalServiceWasmClient] WASM stream busy (${this.consecutiveStreamErrors}/${InternalServiceWasmClient.MAX_CONSECUTIVE_ERRORS})`);

                        if (this.consecutiveStreamErrors >= InternalServiceWasmClient.MAX_CONSECUTIVE_ERRORS) {
                            console.error('[InternalServiceWasmClient] Max consecutive errors reached, attempting recovery...');
                            const recovered = await this.attemptRecovery('Max consecutive stream errors');
                            if (!recovered) {
                                break;
                            }
                            // Recovery succeeded, reset counter
                            this.consecutiveStreamErrors = 0;
                        } else {
                            // Wait with exponential backoff before retry
                            const delay = Math.min(1000 * Math.pow(2, this.consecutiveStreamErrors - 1), 5000);
                            await new Promise(resolve => setTimeout(resolve, delay));
                        }
                        continue;
                    }

                    this.handleError(wrapError(`Message processing error: ${error}`, error));
                    // Wait a bit before retrying
                    await new Promise(resolve => setTimeout(resolve, 1000));
                }
            }
        } catch (error) {
            this.handleError(wrapError(`Message processing loop error: ${error}`, error));
        }
        console.log('[InternalServiceWasmClient] Message processing loop ended');
        this.initializationComplete = false;
        // Reset flag so message processing can restart on reconnection
        this.messageProcessingStarted = false;
    }

    /**
     * Attempt to recover the message processing loop by restarting the WebSocket connection.
     * Returns true if recovery succeeded, false if it failed and loop should exit.
     */
    private async attemptRecovery(reason: string): Promise<boolean> {
        // Prevent concurrent recovery attempts
        if (this.isRecovering) {
            console.log('[InternalServiceWasmClient] Recovery already in progress, waiting...');
            await new Promise(resolve => setTimeout(resolve, 1000));
            return !this.shouldStopProcessing;
        }

        this.isRecovering = true;

        try {
            if (this.recoveryAttempts >= InternalServiceWasmClient.MAX_RECOVERY_ATTEMPTS) {
                console.error(`[InternalServiceWasmClient] Max recovery attempts (${InternalServiceWasmClient.MAX_RECOVERY_ATTEMPTS}) exceeded`);
                const error = new Error(`Message loop died: ${reason}. Recovery failed after ${this.recoveryAttempts} attempts.`);
                this.notifyMessageLoopDied(error, false);
                return false;
            }

            this.recoveryAttempts++;
            const delay = InternalServiceWasmClient.RECOVERY_BASE_DELAY_MS * Math.pow(2, this.recoveryAttempts - 1);
            console.log(`[InternalServiceWasmClient] Recovery attempt ${this.recoveryAttempts}/${InternalServiceWasmClient.MAX_RECOVERY_ATTEMPTS} (waiting ${delay}ms)...`);

            await new Promise(resolve => setTimeout(resolve, delay));

            // Check if we should stop before attempting recovery
            if (this.shouldStopProcessing) {
                console.log('[InternalServiceWasmClient] Stop flag set during recovery, aborting');
                return false;
            }

            // Attempt to restart the WebSocket connection
            console.log('[InternalServiceWasmClient] Restarting WebSocket connection...');
            await this.restart_ws_connection();

            console.log('[InternalServiceWasmClient] Recovery successful!');
            this.recoveryAttempts = 0; // Reset on success
            this.notifyMessageLoopDied(new Error(`Recovered from: ${reason}`), true);
            return true;
        } catch (error) {
            console.error(`[InternalServiceWasmClient] Recovery attempt ${this.recoveryAttempts} failed:`, error);

            if (this.recoveryAttempts >= InternalServiceWasmClient.MAX_RECOVERY_ATTEMPTS) {
                const finalError = wrapError(`Message loop died: ${reason}. Recovery failed: ${error}`, error);
                this.notifyMessageLoopDied(finalError, false);
                return false;
            }

            // Will retry on next iteration
            return !this.shouldStopProcessing;
        } finally {
            this.isRecovering = false;
        }
    }

    /**
     * Notify listeners that the message loop died
     */
    private notifyMessageLoopDied(error: Error, recovered: boolean): void {
        if (this.messageLoopDiedHandler) {
            try {
                this.messageLoopDiedHandler(error, recovered);
            } catch (handlerError) {
                console.error('[InternalServiceWasmClient] Error in messageLoopDiedHandler:', handlerError);
            }
        }
    }

    private handleMessage(message: InternalServiceResponse): void {
        // PERF FIX: Removed per-message logging that was causing UI freezes
        // JSON.stringify on every message is extremely expensive
        try {
            // Handle specific message types for client state management
            if (isResponseType(message, 'ConnectSuccess')) {
                this.currentCid = message.ConnectSuccess.cid.toString();
                this.isConnected = true;
                // Only log important state changes
                console.log('InternalServiceWasmClient: ConnectSuccess received, CID:', this.currentCid);
            } else if (isResponseType(message, 'RegisterSuccess')) {
                this.currentCid = message.RegisterSuccess.cid.toString();
                this.isConnected = true;
                console.log('InternalServiceWasmClient: RegisterSuccess received, CID:', this.currentCid);
            } else if (isResponseType(message, 'ServiceConnectionAccepted')) {
                // Connection to service established
                console.log('Service connection accepted');
            }

            // Call the user-provided message handler
            if (this.messageHandler) {
                this.messageHandler(message);
            }
        } catch (error) {
            this.handleError(wrapError(`Error handling message: ${error}`, error));
        }
    }

    private handleError(error: Error): void {
        if (this.errorHandler) {
            this.errorHandler(error);
        } else if (this.errorListeners.length === 0) {
            console.error('WASM Client Error:', error);
        }
        // Listeners are additional, not alternative: one throwing must not stop
        // the others, and none of them replaces the caller's handler.
        for (const listener of this.errorListeners) {
            try {
                listener(error);
            } catch (listenerError) {
                console.error('Error listener threw:', listenerError);
            }
        }
    }

    private async waitForResponse<T>(responseType: string, timeout: number = 30000): Promise<T> {
        return new Promise((resolve, reject) => {
            const timeoutId = setTimeout(() => {
                reject(new Error(`Timeout waiting for ${responseType} after ${timeout}ms`));
            }, timeout);

            const originalHandler = this.messageHandler;

            const responseHandler = (message: InternalServiceResponse) => {
                // For registration with connect_after_register=true, accept either RegisterSuccess or ConnectSuccess
                const isRegisterRequest = responseType === 'RegisterSuccess';
                const hasConnectSuccess = isResponseType(message, 'ConnectSuccess');
                const hasRegisterSuccess = responseType in message;

                if (hasRegisterSuccess || (isRegisterRequest && hasConnectSuccess)) {
                    clearTimeout(timeoutId);
                    this.messageHandler = originalHandler; // Restore original handler

                    // Always call the original handler to ensure events are propagated
                    if (originalHandler) {
                        originalHandler(message);
                    }

                    if (hasRegisterSuccess) {
                        // TS-PATTERN: Dynamic property access on discriminated union — responseType is a runtime string
                        resolve((message as any)[responseType]); // eslint-disable-line @typescript-eslint/no-explicit-any
                    } else if (isRegisterRequest && hasConnectSuccess) {
                        // Registration with connect_after_register=true returns ConnectSuccess
                        // TS-PATTERN: Dynamic property access on discriminated union
                        resolve((message as any)['ConnectSuccess']); // eslint-disable-line @typescript-eslint/no-explicit-any
                    }
                } else if (responseType.replace('Success', 'Failure') in message) {
                    clearTimeout(timeoutId);
                    this.messageHandler = originalHandler; // Restore original handler
                    // TS-PATTERN: Dynamic property access on discriminated union — responseType is a runtime string
                    const failure = (message as any)[responseType.replace('Success', 'Failure')]; // eslint-disable-line @typescript-eslint/no-explicit-any
                    reject(new Error(failure.message || `${responseType} failed`));
                } else {
                    // Call original handler for other messages
                    if (originalHandler) {
                        originalHandler(message);
                    }
                }
            };

            this.messageHandler = responseHandler;
        });
    }

    private ensureInitialized(): void {
        if (!this.wasmModule || !this.initializationComplete) {
            console.error('WASM client not properly initialized', {
                hasWasmModule: !!this.wasmModule,
                initializationComplete: this.initializationComplete,
                wasmIsInitialized: this.wasmModule?.is_initialized()
            });
            throw new Error('WASM client not initialized. Call init() first.');
        }
    }

    /**
     * Enable orphan mode for the current connection
     * When enabled, sessions will persist even when the TCP connection drops
     */
    async setOrphanMode(enabled: boolean): Promise<ConnectionManagementSuccess | ConnectionManagementFailure> {
        this.ensureInitialized();

        const configCommand: ConfigCommand = {
            SetConnectionOrphan: {
                allow_orphan_sessions: enabled
            }
        };

        const request: InternalServiceRequest = {
            ConnectionManagement: {
                request_id: InternalServiceWasmClient.generateUUID(),
                management_command: configCommand
            }
        };

        await this.wasmModule!.send_direct_to_internal_service(request);

        // Wait for ConnectionManagementSuccess or ConnectionManagementFailure
        return this.waitForConnectionManagementResponse();
    }

    /**
     * Claim an existing session (take over from another connection)
     * @param sessionCid The CID of the session to claim
     * @param onlyIfOrphaned If true, only claim if the session is orphaned
     */
    async claimSession(sessionCid: bigint | string, onlyIfOrphaned: boolean = false): Promise<ConnectionManagementSuccess | ConnectionManagementFailure> {
        this.ensureInitialized();

        const cid = typeof sessionCid === 'string' ? BigInt(sessionCid) : sessionCid;

        const configCommand: ConfigCommand = {
            ClaimSession: {
                session_cid: cid,
                only_if_orphaned: onlyIfOrphaned
            }
        };

        const request: InternalServiceRequest = {
            ConnectionManagement: {
                request_id: InternalServiceWasmClient.generateUUID(),
                management_command: configCommand
            }
        };

        await this.wasmModule!.send_direct_to_internal_service(request);

        return this.waitForConnectionManagementResponse();
    }

    /**
     * Disconnect orphan sessions
     * @param sessionCid Optional - if provided, disconnect specific session. If null, disconnect all orphan sessions.
     */
    async disconnectOrphan(sessionCid?: bigint | string | null): Promise<ConnectionManagementSuccess | ConnectionManagementFailure> {
        this.ensureInitialized();

        const cid = sessionCid ? (typeof sessionCid === 'string' ? BigInt(sessionCid) : sessionCid) : null;

        const configCommand: ConfigCommand = {
            DisconnectOrphan: {
                session_cid: cid
            }
        };

        const request: InternalServiceRequest = {
            ConnectionManagement: {
                request_id: InternalServiceWasmClient.generateUUID(),
                management_command: configCommand
            }
        };

        await this.wasmModule!.send_direct_to_internal_service(request);

        return this.waitForConnectionManagementResponse();
    }

    /**
     * Wait for a connection management response
     */
    private async waitForConnectionManagementResponse(timeout: number = 30000): Promise<ConnectionManagementSuccess | ConnectionManagementFailure> {
        return new Promise((resolve, reject) => {
            const timeoutId = setTimeout(() => {
                reject(new Error(`Timeout waiting for ConnectionManagement response after ${timeout}ms`));
            }, timeout);

            const originalHandler = this.messageHandler;

            const responseHandler = (message: InternalServiceResponse) => {
                if (isResponseType(message, 'ConnectionManagementSuccess')) {
                    clearTimeout(timeoutId);
                    this.messageHandler = originalHandler;

                    if (originalHandler) {
                        originalHandler(message);
                    }

                    resolve(message.ConnectionManagementSuccess);
                } else if (isResponseType(message, 'ConnectionManagementFailure')) {
                    clearTimeout(timeoutId);
                    this.messageHandler = originalHandler;

                    if (originalHandler) {
                        originalHandler(message);
                    }

                    resolve(message.ConnectionManagementFailure);
                } else {
                    // Pass through other messages
                    if (originalHandler) {
                        originalHandler(message);
                    }
                }
            };

            this.messageHandler = responseHandler;
        });
    }

    /**
     * Generate a UUID v4 string for use as request_id
     */
    static generateUUID(): string {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }
}

export default InternalServiceWasmClient;

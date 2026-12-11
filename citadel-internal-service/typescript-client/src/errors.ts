/**
 * Errors that cross a layer keep what they wrap: ES2020 has no `Error` options, so `cause` is
 * assigned. The agent's typed refusals cross `init` unchanged, so the page can branch on them
 * (`AgentStoreHeldError`: follow the tab that holds the store; `AgentLeaseHeldError`: reach the
 * installed agent).
 */
import { AgentLeaseHeldError, AgentStoreHeldError } from './transport/agent-errors.js';

export function wrapError(message: string, cause: unknown): Error & { cause: unknown } {
    return Object.assign(new Error(message), { cause });
}

/** What `init` throws for `error`: the agent's typed refusals as they are, anything else wrapped. */
export function initFailure(error: unknown): Error {
    if (error instanceof AgentStoreHeldError || error instanceof AgentLeaseHeldError) return error;
    return wrapError(`Failed to initialize WASM client: ${error}`, error);
}

/**
 * The in-page agent's typed refusals to start, on their own so a page can tell them apart
 * (`instanceof`) without loading the worker transport that raises them.
 */

/**
 * Another tab's agent holds the store this one was to run over. Only one agent may run per
 * store, so this tab reaches that agent through the tab that holds it, as a follower does.
 */
export class AgentStoreHeldError extends Error {
    constructor(readonly store: string) {
        super(`another tab's agent holds the store ${store}`);
        this.name = 'AgentStoreHeldError';
    }
}

/**
 * The installed agent holds an unexpired writer lease over this browser store
 * (citadel-internal-service docs/AGENT-HANDOVER.md): the page reaches the installed agent instead.
 */
export class AgentLeaseHeldError extends Error {
    constructor(readonly reason: string) {
        super(`the installed agent is the writer: ${reason}`);
        this.name = 'AgentLeaseHeldError';
    }
}

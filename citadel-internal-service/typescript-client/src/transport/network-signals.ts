/**
 * What a browser knows about network changes, for the in-page agent: a worker has no route socket
 * to watch, so the page forwards these as `network_hint` messages and the agent's supervisor hears
 * each as one change (citadel-internal-service supervisor/adapters/hints.rs). Without them the
 * agent's watch never opened, and the page was told every few seconds that it was retrying.
 *
 * The four sources a browser has: `online` and `offline` on the window, `change` on
 * `navigator.connection` where it exists (Chromium; Safari has none), and the page becoming
 * visible again, since a phone can change networks while the page is hidden and its worker
 * frozen, with no event delivered. The WebSocket to the server watches its own liveness inside
 * the agent; nothing here duplicates that.
 */

/** Mirrors `NetworkHintReason` in citadel-internal-service-wasm-agent's envelope.rs. */
export type NetworkHintReason = 'online' | 'offline' | 'connection_changed' | 'shown';

export interface NetworkSignals {
    /** Calls `onHint` for each possible change until the returned function is called. */
    subscribe(onHint: (reason: NetworkHintReason) => void): () => void;
}

export interface SignalTarget {
    addEventListener(type: string, listener: () => void): void;
    removeEventListener(type: string, listener: () => void): void;
}

/** The browser objects the signals come from, handed in so the wiring is testable without one. */
export interface NetworkSignalSurfaces {
    readonly window: SignalTarget;
    readonly document: SignalTarget & { readonly visibilityState: string };
    /** `navigator.connection`, or undefined where the browser has none. */
    readonly connection: SignalTarget | undefined;
}

export function browserNetworkSignals(surfaces: NetworkSignalSurfaces): NetworkSignals {
    return {
        subscribe(onHint: (reason: NetworkHintReason) => void): () => void {
            const online = (): void => onHint('online');
            const offline = (): void => onHint('offline');
            const changed = (): void => onHint('connection_changed');
            const visibility = (): void => {
                if (surfaces.document.visibilityState === 'visible') onHint('shown');
            };
            surfaces.window.addEventListener('online', online);
            surfaces.window.addEventListener('offline', offline);
            surfaces.connection?.addEventListener('change', changed);
            surfaces.document.addEventListener('visibilitychange', visibility);
            return (): void => {
                surfaces.window.removeEventListener('online', online);
                surfaces.window.removeEventListener('offline', offline);
                surfaces.connection?.removeEventListener('change', changed);
                surfaces.document.removeEventListener('visibilitychange', visibility);
            };
        },
    };
}

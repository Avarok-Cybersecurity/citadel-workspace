/**
 * The bug report's recorders on this page, installed first in main.tsx: the console ring (ring.ts)
 * and the connection trace (connection-trace.ts), with the page's ports and the events it hears.
 * The trace is kept in this window's session store, which a reload keeps and closing the window
 * (or quitting the installed app) clears.
 */
import { eventEmitter } from '@/lib/event-emitter';
import { debugLog } from '@/lib/debug-config';
import { closeCode, failureClass, installConnectionTrace, traceConnection, WINDOW_SHAPE, type ConnectionEvent, type TracePorts } from './connection-trace';
import { installConsoleRing } from './ring';

export { consoleRingSnapshot } from './ring';

const TRACE_KEY: string = 'citadel:connection-trace';
const WINDOW_KEY: string = 'citadel:connection-trace-window';

function sessionRead(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch (error: unknown) {
    debugLog('ConnectionTrace', 'the session store cannot be read', error);
    return null;
  }
}

function sessionWrite(key: string, value: string): void {
  try {
    window.sessionStorage.setItem(key, value);
  } catch (error: unknown) {
    // Quota or a blocked store: the trace still holds this page's events in memory.
    debugLog('ConnectionTrace', 'the session store cannot be written', error);
  }
}

/** This window's random id, the same across its reloads; nothing links it to anyone. */
function windowId(): string {
  const saved: string | null = sessionRead(WINDOW_KEY);
  if (saved !== null && WINDOW_SHAPE.test(saved)) return saved;
  const id: string = [...crypto.getRandomValues(new Uint8Array(4))].map((b: number): string => b.toString(16).padStart(2, '0')).join('');
  sessionWrite(WINDOW_KEY, id);
  return id;
}

const PAGE_PORTS: TracePorts = {
  now: (): number => Date.now(),
  load: (): unknown => {
    const text: string | null = sessionRead(TRACE_KEY);
    if (text === null) return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return null;
    }
  },
  save: (events: readonly ConnectionEvent[]): void => sessionWrite(TRACE_KEY, JSON.stringify(events)),
};

function navigationType(): string {
  const entry: PerformanceEntry | undefined = performance.getEntriesByType('navigation')[0];
  return entry !== undefined && 'type' in entry && typeof entry.type === 'string' ? entry.type : 'unknown';
}

let tracing: boolean = false;

function traceThisPage(): void {
  if (tracing) return;
  tracing = true;
  installConnectionTrace(windowId(), PAGE_PORTS);
  const sw: ServiceWorkerContainer | undefined = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
  traceConnection('page', `load:${navigationType()}:${sw?.controller ? 'controlled' : 'uncontrolled'}`);
  sw?.addEventListener('controllerchange', (): void => traceConnection('sw-controller', 'changed'));
  window.addEventListener('pagehide', (): void => traceConnection('page', 'unload'));
  eventEmitter.on('on-ws-connection-success', (): void => traceConnection('socket-up', 'ok'));
  eventEmitter.on('websocket-disconnected', (p: { reason?: unknown } | undefined): void => traceConnection('socket-down', closeCode(String(p?.reason ?? ''))));
  eventEmitter.on('connection-failure', (p: { error?: unknown } | undefined): void => traceConnection('socket-failed', failureClass(String(p?.error ?? ''))));
  eventEmitter.on('instance:leader-changed', (p: { isLeader?: unknown } | undefined): void => traceConnection('leader', p?.isLeader === true ? 'leader' : 'follower'));
}

/** Starts both recorders; a second call keeps the first. */
export function installPageDiagnostics(): void {
  installConsoleRing(console, Date.now);
  traceThisPage();
}

/**
 * What this window did to reach the agent, for a bug report's "Connection" section: transport
 * choices, sockets up and down with their close codes, lease refusals, leadership, staleness,
 * service-worker controller changes, page loads and unloads (so reloads), and automatic frames
 * (typing, receipts, probes: lib/p2p/automatic-send-failure.ts) that could not go, each with its time. Held in memory and in this
 * window's session store, so it survives the reload an incident usually spans; nothing is sent
 * until a person sends a report (RECOVERY-DESIGN.md §3.1).
 *
 * Kinds and short tokens only: a detail that is not a token is replaced, and failure text is
 * classified into a fixed list, so no message, address, name or id reaches a report. The one id is
 * this window's own random one. Pure over its ports; the page's are connection-trace-page.ts.
 */

export const TRACE_KINDS = [
  'page', 'probe', 'transport', 'client-open', 'open-refused', 'bring-back', 'lease-released',
  'socket-up', 'socket-down', 'socket-failed', 'leader', 'stale', 'sw-controller', 'auto-send-failed',
  'mirror', 'sessions-back', 'page-sessions',
] as const;
export type TraceKind = typeof TRACE_KINDS[number];

export interface ConnectionEvent {
  readonly at: number;
  readonly window: string;
  readonly kind: TraceKind;
  readonly detail: string;
}

export interface TracePorts {
  readonly now: () => number;
  /** What this window saved before a reload; anything not a list of events is ignored. */
  readonly load: () => unknown;
  readonly save: (events: readonly ConnectionEvent[]) => void;
}

export const TRACE_LIMIT: number = 100;
/** The control plane checks the same shapes (deploy/tenant-worker/control/bug-report-shape.mjs). */
export const DETAIL_SHAPE: RegExp = /^[A-Za-z0-9._:-]{0,80}$/u;
export const WINDOW_SHAPE: RegExp = /^[0-9a-f]{8}$/u;
const KINDS: ReadonlySet<string> = new Set<string>(TRACE_KINDS);

export const isConnectionEvent = (v: unknown): v is ConnectionEvent => {
  if (typeof v !== 'object' || v === null) return false;
  const e: { readonly at?: unknown; readonly window?: unknown; readonly kind?: unknown; readonly detail?: unknown } = v;
  return Object.keys(v).length === 4 && Number.isSafeInteger(e.at) && typeof e.window === 'string' && WINDOW_SHAPE.test(e.window)
    && typeof e.kind === 'string' && KINDS.has(e.kind) && typeof e.detail === 'string' && DETAIL_SHAPE.test(e.detail);
};

export class ConnectionTrace {
  private readonly events: ConnectionEvent[];

  constructor(private readonly limit: number, private readonly window: string, private readonly ports: TracePorts) {
    if (!Number.isInteger(limit) || limit <= 0) throw new Error('a connection trace holds a positive whole number of events');
    if (!WINDOW_SHAPE.test(window)) throw new Error('a window id is eight lower-case hex digits');
    const saved: unknown = ports.load();
    this.events = (Array.isArray(saved) ? saved.filter(isConnectionEvent) : []).slice(-limit);
  }

  record(kind: TraceKind, detail: string): void {
    this.events.push({ at: this.ports.now(), window: this.window, kind, detail: DETAIL_SHAPE.test(detail) ? detail : 'unrecognised' });
    if (this.events.length > this.limit) this.events.splice(0, this.events.length - this.limit);
    this.ports.save(this.snapshot());
  }

  /** Records only when `detail` differs from this kind's last event: a repeated poll adds nothing. */
  recordChange(kind: TraceKind, detail: string): void {
    const last: ConnectionEvent | undefined = this.events.findLast((e: ConnectionEvent): boolean => e.kind === kind);
    if (last?.detail !== detail) this.record(kind, detail);
  }

  snapshot(): readonly ConnectionEvent[] {
    return [...this.events];
  }
}

/** A failure's text as one of a fixed list of words; the text itself never leaves here. */
export function failureClass(text: string): string {
  if (/superseded build/iu.test(text)) return 'stale-tab';
  if (/lease/iu.test(text)) return 'lease-held';
  if (/store.*held|held.*store/iu.test(text)) return 'store-held';
  if (/WebSocket connection (failed|lost)/iu.test(text)) return 'ws-failed';
  if (/Failed to initialize WASM client/iu.test(text)) return 'wasm-init';
  if (/timed? ?out/iu.test(text)) return 'timeout';
  return 'other';
}

/** An error's class name, a code identifier (`AgentLeaseHeldError`); never its message. */
export function errorName(error: unknown): string {
  return error instanceof Error && /^[A-Za-z]{1,40}$/u.test(error.name) ? error.name : 'unknown';
}

/** A WebSocket close code in `reason`, or 'no-code'; nothing else of the reason is kept. */
export function closeCode(reason: string): string {
  return /\b(1\d{3}|[34]\d{3})\b/u.exec(reason)?.[1] ?? 'no-code';
}

let installed: ConnectionTrace | null = null;

/** Starts this window's trace; a second call keeps the first. */
export function installConnectionTrace(window: string, ports: TracePorts): ConnectionTrace {
  installed ??= new ConnectionTrace(TRACE_LIMIT, window, ports);
  return installed;
}

/**
 * Notes an event. Before main.tsx installs the trace (a worker, a unit test) there is nowhere to
 * hold it, and a diagnostic must never break the code it observes, so it is dropped.
 */
export function traceConnection(kind: TraceKind, detail: string): void {
  installed?.record(kind, detail);
}

/** Notes an event unless it repeats this kind's last one (a poll); dropped before install, as above. */
export function traceConnectionChange(kind: TraceKind, detail: string): void {
  installed?.recordChange(kind, detail);
}

/** What the trace holds now; empty when it was never installed. */
export function connectionTraceSnapshot(): readonly ConnectionEvent[] {
  return installed === null ? [] : installed.snapshot();
}

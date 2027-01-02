/**
 * Everything the About page does to the world, handed to it: how the computer is asked about, when
 * the page is on screen, and what the browser says of itself. `PAGE_ABOUT_PORTS` is the app's.
 */
import { agentCapabilities, type AgentOffers } from '@/lib/agent-conversations/capabilities';
import { conversationSender, type RequestSender } from '@/lib/agent-conversations/sender';
import type { BrowserFigures } from '@/lib/about/figures';
import { MACHINE_ANSWERS_WITHIN_MS, machineAsker, type MachineStatsRequest } from '@/lib/about/machine-ask';
import type { MachinePorts } from '@/lib/about/watch-machine';
import { pageVisibility, type BooleanSignal } from '@/lib/browser-signals';
import type { AppNetRequest } from '@/lib/desktop/task-manager/net-ask';
import { eventEmitter } from '@/lib/event-emitter';

export interface AboutPorts {
  readonly machine: MachinePorts;
  /** Whether `element` is on screen: in a window that is open, in a page that is in front. */
  readonly shown: (element: Element) => BooleanSignal;
  readonly browser: () => BrowserFigures;
}

/** A question to this device's agent, whose answer names the request. */
export function sendToAgent(request: MachineStatsRequest | AppNetRequest, requestId: string): Promise<void> {
  const send: RequestSender | null = conversationSender();
  if (send === null) return Promise.reject(new Error('the websocket service is not ready'));
  return send(request, requestId);
}

/** A minimised window, a tab behind another and a page scrolled away draw nothing: none of them asks. */
function onScreen(element: Element): BooleanSignal {
  const page: BooleanSignal = pageVisibility(document);
  let drawn: boolean = false;
  return {
    read: (): boolean => drawn && page.read(),
    subscribe: (listener: () => void): (() => void) => {
      const watcher: IntersectionObserver = new IntersectionObserver((entries: IntersectionObserverEntry[]): void => {
        drawn = entries[entries.length - 1]?.isIntersecting ?? drawn;
        listener();
      });
      watcher.observe(element);
      const offPage: () => void = page.subscribe(listener);
      return (): void => { watcher.disconnect(); offPage(); };
    },
  };
}

const known = (value: unknown): number | null => (typeof value === 'number' && value > 0 ? value : null);

export const PAGE_ABOUT_PORTS: AboutPorts = {
  machine: {
    reads: (): Promise<boolean> => agentCapabilities().then((offers: AgentOffers): boolean => offers.readsMachine),
    ask: machineAsker({ send: sendToAgent, timeoutMs: MACHINE_ANSWERS_WITHIN_MS, newRequestId: (): string => crypto.randomUUID() }),
    onConnected: (run: () => void): (() => void) => eventEmitter.on('on-ws-connection-success', run),
    after: (ms: number, run: () => void): (() => void) => { const timer: ReturnType<typeof setTimeout> = setTimeout(run, ms); return (): void => clearTimeout(timer); },
  },
  shown: onScreen,
  // `deviceMemory` is Chromium's alone, and not in TypeScript's DOM library.
  browser: (): BrowserFigures => ({ cores: known(navigator.hardwareConcurrency), memoryGb: known((navigator as { readonly deviceMemory?: unknown }).deviceMemory), userAgent: navigator.userAgent }),
};

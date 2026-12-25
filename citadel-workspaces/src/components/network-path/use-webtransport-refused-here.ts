/** Whether this page's agent is in a browser whose WebTransport our relays refuse (browser-webtransport.ts). */
import { useSyncExternalStore } from 'react';
import { agentMode, type AgentMode } from '@/lib/mobile-onboarding/agent-mode';
import { webTransportRefusedHere, type BrowserWebTransport } from '@/lib/network-path/browser-webtransport';
import { browserWebTransport } from '@/lib/network-path/browser-webtransport-device';

export function useWebTransportRefusedHere(): boolean {
  const mode: AgentMode = useSyncExternalStore(agentMode.subscribe, agentMode.get);
  const browser: BrowserWebTransport = useSyncExternalStore(browserWebTransport.subscribe, browserWebTransport.get);
  return webTransportRefusedHere(mode, browser);
}

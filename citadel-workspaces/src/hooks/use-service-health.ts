import { useEffect, useState } from 'react';
import { eventEmitter } from '@/lib/event-emitter';

interface ServiceHealth {
  isHealthy: boolean;
  lastCheck: number;
  error?: string;
}

/**
 * Whether the local agent is reachable.
 *
 * `healthCheckService` (which now re-reads on each change, health-signals.ts) long
 * emitted `service-health` to **zero listeners** — so the app knew the internal
 * service was down and told nobody. The user met it as scattered, uncorrelated
 * per-operation failures, or as silence.
 *
 * Distinct from `useOnlineStatus`, which reports the DEVICE's connectivity. The
 * agent runs on localhost: it can be dead while the browser is perfectly online,
 * and that produces exactly the "app simply stops working" symptom the offline
 * banner exists to explain.
 *
 * Starts optimistic. Health checks start only after the first connection attempt
 * (useConnectionHandler), and opening with a red banner that resolves itself
 * would train people to ignore it.
 */
export function useServiceHealth(): { isHealthy: boolean } {
  const [isHealthy, setIsHealthy] = useState(true);

  useEffect(() => {
    const handler = (health: unknown): void => {
      const h: ServiceHealth | undefined = health as ServiceHealth | undefined;
      if (typeof h?.isHealthy === 'boolean') setIsHealthy(h.isHealthy);
    };
    // A connection just made is the answer; the check that follows it only arrives later.
    const connected = (): void => setIsHealthy(true);
    eventEmitter.on('service-health', handler);
    eventEmitter.on('on-ws-connection-success', connected);
    return (): void => {
      eventEmitter.off('service-health', handler);
      eventEmitter.off('on-ws-connection-success', connected);
    };
  }, []);

  return { isHealthy };
}

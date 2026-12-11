/**
 * This page's agent-health reading, published as `service-health` (health-monitor.ts says how).
 */
import { eventEmitter } from './event-emitter';
import { PAGE_WINDOW_TIMER } from './page-timer';
import { pageHealthSignals } from './health-signals';
import { HealthCheckService, type ServiceHealth } from './health-monitor';

export type { ServiceHealth } from './health-monitor';

export const healthCheckService: HealthCheckService = new HealthCheckService({
  signals: pageHealthSignals,
  publish: (health: ServiceHealth): void => { eventEmitter.emit('service-health', health); },
  now: (): number => Date.now(),
  timer: PAGE_WINDOW_TIMER,
});

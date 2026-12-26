/**
 * One tab of the app deciding who leads, with the real channel, the real locks and no page around it
 * (checks-tab-election). `?at=<epoch ms>` holds its start until that moment, so that two tabs start together.
 * `window.__led` is every change of its leadership, on the clock all tabs share.
 */
import { useEffect } from 'react';
import { eventEmitter } from '@/lib/event-emitter';
import { instanceChannel } from '@/lib/multi-instance';

let started = false;
function Tab() {
  useEffect(() => {
    if (started) return;
    started = true;
    const led = /** @type {{ at: number, leads: boolean }[]} */ ([]);
    const page = /** @type {{ __led?: typeof led, __startedAt?: number }} */ (/** @type {unknown} */ (window));
    page.__led = led;
    eventEmitter.on('leader-changed', (/** @type {{ isLeader: boolean }} */ { isLeader }) => { led.push({ at: Date.now(), leads: isLeader }); });
    const at = Number(new URLSearchParams(location.search).get('at') ?? 0);
    setTimeout(() => {
      while (Date.now() < at) { /* the last few ms: a timer is not exact enough for "the same moment" */ }
      page.__startedAt = Date.now();
      instanceChannel.start();
    }, Math.max(0, at - Date.now() - 20));
  }, []);
  return <p className="p-4 text-foreground">One tab of the app</p>;
}

export const TAB_ELECTION_SCENARIOS = { 'tab-election': () => <Tab /> };

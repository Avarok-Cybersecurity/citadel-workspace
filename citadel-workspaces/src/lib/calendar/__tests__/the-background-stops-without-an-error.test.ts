/**
 * The background's reminder pass that is in flight when the work stops (the window's Calendar
 * binding closing) meets its ports refusing `closed`: that is the stop, so nothing is reported.
 * Control: the same refusal while the work runs is reported.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { startCalendarBackground } from '../calendar-background';
import { PortRefused, type CalendarPorts } from '../ports';
import { realEngine } from './engine-rig';
import { NY } from './event-fixture';
import { noticeMember, settle, type NoticeMember } from './notice-rig';
import { NO_AGENT_SIDE } from './no-agent';

const stops: (() => void)[] = [];
afterEach(() => { stops.splice(0).forEach((stop) => stop()); });

/** The member's ports, with the first read of reminder plans held until `refuse` is called. */
function heldRead(m: NoticeMember): { ports: CalendarPorts; refuse: () => void } {
  let refuse: () => void = (): void => { throw new Error('nothing was read yet'); };
  const keys = (): Promise<string[]> => new Promise<string[]>((_ok, fail) => { refuse = (): void => fail(new PortRefused('KvList', { unavailable: 'closed' })); });
  return { ports: { ...m.ports, storage: { ...m.ports.storage, keys } }, refuse: (): void => refuse() };
}

function begin(ports: CalendarPorts, reported: string[]): () => void {
  const stop: () => void = startCalendarBackground({ ports, engine: realEngine(), me: 'ana', nodeName: (id: string) => id, deviceZone: NY, report: (what: string): void => { reported.push(what); }, agent: NO_AGENT_SIDE });
  stops.push(stop);
  return stop;
}

describe('the background work stopping', () => {
  it('does not report the refusal its own stop caused', async () => {
    const reported: string[] = [];
    const { ports, refuse } = heldRead(noticeMember('ana', new Map(), Date.parse('2024-07-16T13:00:00Z')));
    const stop: () => void = begin(ports, reported);
    await settle();
    stop();
    refuse();
    await settle();
    expect(reported).toEqual([]);
  });

  it('control: reports the same refusal while it runs', async () => {
    const reported: string[] = [];
    const { ports, refuse } = heldRead(noticeMember('ana', new Map(), Date.parse('2024-07-16T13:00:00Z')));
    begin(ports, reported);
    await settle();
    refuse();
    await settle();
    expect(reported).toEqual(['[calendar] reminders could not be handled']);
  });
});

/**
 * What each view shows: the context view the place alone; the everything view every source left
 * on, each event under the source it came from, once however many routes it arrived by.
 */
import { describe, expect, it } from 'vitest';
import { aggregate, eventIdentity, shownSources, splitContextRead, type Aggregate, type SourceRead } from '../sources/aggregate';
import { entryKey, type CalendarEntry } from '../store';
import { event } from './event-fixture';
import { inherited, standup, upPulled } from './placement-fixture';

const onPage = (node: string, id: string, source: 'node' | 'authored' = 'node'): CalendarEntry =>
  ({ key: entryKey(source, node, source === 'authored' ? 'bob' : null, `cal/event/${id}`), source, event: event({ id, origin_node: node, title: id }) });
const privateOn = (node: string, id: string): CalendarEntry =>
  ({ key: entryKey('private', node, null, `cal/private/${id}`), source: 'private', event: event({ id, origin_node: node, title: id }) });
const keys = (m: ReadonlyMap<string, CalendarEntry>): string[] => [...m.values()].map((e: CalendarEntry) => (e.source === 'inherited' ? 'inherited' : e.event.id)).sort();

describe('the everything view', () => {
  const reads: SourceRead[] = [
    { sourceId: 'page:n1', entries: [standup, inherited, upPulled] },
    { sourceId: 'page:company', entries: [onPage('company', 'allhands')] },
    { sourceId: 'page:team-d', entries: [onPage('team-d', 'review', 'authored')] },
    { sourceId: 'mine', entries: [privateOn('n1', 'dentist')] },
  ];
  const all: ReadonlySet<string> = new Set(reads.map((r: SourceRead) => r.sourceId));

  it('shows every source left on, each event under the source it came from', () => {
    const got: Aggregate = aggregate(reads, all);
    expect(keys(got.entries)).toEqual(['allhands', 'dentist', 'review', 'standup']);
    expect(got.sourceOf.get(standup.key)).toBe('page:n1');
    expect(got.sourceOf.get(privateOn('n1', 'dentist').key)).toBe('mine');
  });

  it('shows an event once: its own page wins over a projection or a pull; control: alone, the copy shows', () => {
    const got: Aggregate = aggregate(reads, all);
    expect(got.sourceOf.get(onPage('company', 'allhands').key)).toBe('page:company');
    expect(got.entries.has(inherited.key)).toBe(false);
    expect(got.sourceOf.get(onPage('team-d', 'review', 'authored').key)).toBe('page:team-d');
    const pageOnly: Aggregate = aggregate(reads, new Set(['page:n1']));
    expect(keys(pageOnly.entries)).toEqual(['inherited', 'review', 'standup']);
  });

  it('leaves out a source switched off', () => {
    expect(keys(aggregate(reads, new Set(['page:company', 'mine'])).entries)).toEqual(['allhands', 'dentist']);
    expect(aggregate(reads, new Set()).entries.size).toBe(0);
  });

  it('knows an inherited copy and its origin are one event', () => {
    expect(eventIdentity(inherited)).toBe(eventIdentity(onPage('company', 'allhands')));
    expect(eventIdentity(standup)).not.toBe(eventIdentity(onPage('company', 'standup')));
  });

  it('keeps a member\'s private copy beside the event it copies (a booking), and both show', () => {
    const posted: CalendarEntry = onPage('n1', 'm1', 'authored');
    const copy: CalendarEntry = privateOn('n1', 'm1');
    expect(eventIdentity(copy)).toBeNull();
    expect(aggregate([{ sourceId: 'page:n1', entries: [posted, copy] }], new Set(['page:n1'])).entries.size).toBe(2);
  });
});

describe('the context view', () => {
  it('is the context alone; the everything view is every source left on', () => {
    expect([...shownSources('context', 'page:n1', new Set(['mine', 'page:x']))]).toEqual(['page:n1']);
    expect([...shownSources('everything', 'page:n1', new Set(['mine', 'page:x']))]).toEqual(['mine', 'page:x']);
  });

  it('keeps a private event made on this page here, and one made elsewhere under the member\'s own', () => {
    const here: CalendarEntry = privateOn('n1', 'here');
    const there: CalendarEntry = privateOn('n2', 'there');
    expect(splitContextRead('page:n1', 'n1', [standup, here, there])).toEqual([
      { sourceId: 'page:n1', entries: [standup, here] }, { sourceId: 'mine', entries: [there] },
    ]);
    expect(splitContextRead('mine', null, [here, there])).toEqual([{ sourceId: 'mine', entries: [here, there] }]);
    expect(splitContextRead('group:g1', null, [here, there])).toEqual([{ sourceId: 'group:g1', entries: [here, there] }, { sourceId: 'mine', entries: [] }]);
  });
});

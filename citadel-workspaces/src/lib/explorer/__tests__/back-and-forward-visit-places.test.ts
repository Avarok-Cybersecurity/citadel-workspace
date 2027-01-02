import { describe, expect, it } from 'vitest';
import { goBack, goForward, goTo, startAt, type PlaceHistory } from '../history';
import { MY_FILES, folderPlace, placeOfHref, searchOfPlace, type ExplorerPlace } from '../place';

const plans: ExplorerPlace = folderPlace({ kind: 'server' }, '/Plans');
const people: ExplorerPlace = { kind: 'people' };

describe('Back and Forward', () => {
  it('step through every kind of place, and a new one drops what was forward', () => {
    const there: PlaceHistory = goTo(goTo(startAt(MY_FILES), plans), people);
    const back: PlaceHistory = goBack(goBack(there));
    expect(back.here).toEqual(MY_FILES);
    expect(goForward(back).here).toEqual(plans);
    expect(goTo(goForward(back), { kind: 'recents' }).future).toEqual([]);
  });
  it('do nothing at either end, and do not stop twice at one folder', () => {
    const start: PlaceHistory = startAt(MY_FILES);
    expect(goBack(start)).toBe(start);
    expect(goForward(start)).toBe(start);
    expect(goTo(start, MY_FILES).past).toEqual([]);
  });
});

describe('a place and a file manager address', () => {
  it('name each other', () => {
    const shared: ExplorerPlace = folderPlace({ kind: 'peer', cid: 18446744073709551557n }, '/Bridge');
    for (const p of [MY_FILES, plans, shared, { kind: 'recents' } as const]) expect(placeOfHref(searchOfPlace(p) ?? '', 7n)).toEqual(p);
    expect(searchOfPlace(people)).toBeNull();
    expect(placeOfHref('?peer_id=nobody', 7n)).toBeNull();
  });
  it('sent by the other person means the storage shared with them', () => {
    expect(placeOfHref('?peer_id=7&path=%2F&via=2', 7n)).toEqual(folderPlace({ kind: 'peer', cid: 2n }, '/'));
  });
});

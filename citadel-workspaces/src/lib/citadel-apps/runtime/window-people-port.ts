/**
 * `window.people` for one running app: who else is in the window it is in. The list is the window
 * frame's (lib/desktop/people/window-people.ts); the app reads it and is told of changes, and
 * nothing of it is the app's to write. Out of it goes a name, person or bot, and an id that is
 * this app's own for that person: made from the install and the account, so it is the same each
 * time, says neither, and is of no use to another app.
 */
import type { PeopleStore, WindowPerson } from '@/lib/desktop/people/window-people';
import type { WindowPeoplePort } from '../host/ports';
import { PEOPLE_MAX, PEOPLE_MAX_NAME_CHARS } from '../sdk/generated/AbiConstants';
import type { PeopleHere } from '../sdk/generated/PeopleHere';
import type { PersonHere } from '../sdk/generated/PersonHere';

/** Hex characters of an id: 128 bits. */
const ID_CHARS: number = 32;
/** Somebody the member's own roster has no name for. What the page calls them is made from their number, which is not the app's to know. */
const UNNAMED: string = 'Someone';

export function windowPeoplePort(store: PeopleStore, installId: string, sha256Hex: (bytes: Uint8Array) => Promise<string>): WindowPeoplePort {
  const ids: Map<bigint, Promise<string>> = new Map();
  const idOf = (cid: bigint): Promise<string> => {
    const known: Promise<string> | undefined = ids.get(cid);
    if (known !== undefined) return known;
    const made: Promise<string> = sha256Hex(new TextEncoder().encode(`citadel window.people 1\n${installId}\n${cid.toString()}`)).then((hex: string): string => hex.slice(0, ID_CHARS));
    ids.set(cid, made);
    return made;
  };
  const person = async (p: WindowPerson): Promise<PersonHere> => ({ id: await idOf(p.cid), name: p.username === null ? UNNAMED : [...p.name].slice(0, PEOPLE_MAX_NAME_CHARS).join(''), kind: p.kind });
  const here = async (): Promise<PeopleHere> => ({ people: await Promise.all(store.get().slice(0, PEOPLE_MAX).map(person)) });
  return {
    WindowPeople: async () => ({ ok: await here() }),
    onChange: (listener: (now: PeopleHere) => void, failed: (error: unknown) => void): (() => void) => {
      let asked: number = 0;
      let stopped: boolean = false;
      const stop: () => void = store.subscribe((): void => {
        asked += 1;
        const mine: number = asked;
        // Only the newest is told: an earlier one that took longer says what no longer is.
        here().then((now: PeopleHere): void => { if (!stopped && mine === asked) listener(now); }, failed);
      });
      return (): void => { stopped = true; stop(); };
    },
  };
}

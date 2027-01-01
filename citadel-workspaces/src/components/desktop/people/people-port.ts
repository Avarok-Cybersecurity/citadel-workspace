/** What a desktop needs from the page to know who else is in its windows, and to write to one of them. */
import type { PeopleWire, PeopleWorld } from '@/lib/desktop/people/window-people';

export interface PeoplePort {
  readonly world: PeopleWorld;
  /** Told whenever the roster may have another name for somebody. */
  readonly onRenamed: (listener: () => void) => () => void;
  /** A hook: the way to the others for this account's session; null until there is one. */
  readonly useWire: (account: bigint | null) => PeopleWire | null;
  /** A hook: whether the person is there to be seen, the page before them and their Online Status on. */
  readonly usePresent: () => boolean;
  /** A hook: opens the conversation with somebody. */
  readonly useMessage: () => (cid: bigint, username: string) => void;
}

/**
 * The faces of the people whose reading stops at this message, under it, most recent first: four
 * faces and a "+N" at most (AvatarGroup). One button: it opens their names in place, under the row,
 * as the delivery tick's details do (StatusDetails), never floating over the messages.
 *
 * Each row reads only its own message's readers (SeenByPort), so a cursor that moves elsewhere does
 * not render it. A row opens into its place (the `seen-by-in` keyframes) rather than pushing the
 * messages below in one jump. Sizes are px: the root font is 14px, so rem sizes shrink.
 */
import { useCallback, useContext, useId, useState, useSyncExternalStore } from 'react';
import { AvatarGroup, type AvatarGroupPerson } from '@/components/shared/avatar-group/AvatarGroup';
import type { GroupNoun } from '@/components/shared/avatar-group/avatar-group-layout';
import { StatusPanel } from '@/components/shared/StatusDetails';
import type { SeenByPort } from '@/lib/chat/seen-by/seen-by-store';
import type { SeenByReader } from '@/lib/chat/seen-by/seen-by-placement';
import { SEEN_BY_MAX_CIRCLES, SEEN_BY_SIZE_PX, seenByLabel } from '@/lib/chat/seen-by/seen-by-label';
import { SeenByContext } from './seen-by-context';
import { SeenByNames } from './SeenByNames';

const NO_PORT: readonly SeenByReader[] = [];
const noSubscription = (): (() => void) => (): void => undefined;

function useReaders(port: SeenByPort | null, messageId: string): readonly SeenByReader[] {
  const subscribe: (listener: () => void) => () => void = useCallback((listener: () => void): (() => void) => port?.subscribe(messageId, listener) ?? noSubscription(), [port, messageId]);
  const read: () => readonly SeenByReader[] = useCallback((): readonly SeenByReader[] => port?.at(messageId) ?? NO_PORT, [port, messageId]);
  return useSyncExternalStore(subscribe, read, read);
}

const NOUN: GroupNoun = { one: 'reader', many: 'readers' };

export function SeenByRow({ messageId }: { messageId: string }): JSX.Element | null {
  const readers: readonly SeenByReader[] = useReaders(useContext(SeenByContext), messageId);
  const [open, setOpen] = useState<boolean>(false);
  const panelId: string = useId();
  if (readers.length === 0) return null;
  const names: string[] = readers.map((r: SeenByReader): string => r.name);
  const people: AvatarGroupPerson[] = readers.map((r: SeenByReader): AvatarGroupPerson => ({ username: r.username, name: r.name, online: null }));
  return (
    <div data-testid="seen-by-row" data-seen-by-for={messageId}>
      <div className="flex h-[44px] animate-seen-by-in items-center justify-end -my-[10px]">
        <button
          type="button"
          aria-label={seenByLabel(names)}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={(): void => setOpen(!open)}
          className="inline-flex h-[44px] min-w-[44px] items-center justify-end rounded-md px-[2px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid="seen-by-trigger"
        >
          <AvatarGroup
            people={people} total={people.length} layout="stack" size={SEEN_BY_SIZE_PX} max={SEEN_BY_MAX_CIRCLES}
            surface="background" presence={false} noun={NOUN} availablePx={null} onOpen={null}
          />
        </button>
      </div>
      {open && (
        <div className="mt-[14px] flex justify-end">
          <StatusPanel id={panelId}>
            <div className="min-w-[160px] space-y-1 text-xs" data-testid="seen-by-details">
              <p className="font-semibold text-foreground">Seen up to here by {names.length}</p>
              <SeenByNames names={names} />
            </div>
          </StatusPanel>
        </div>
      )}
    </div>
  );
}

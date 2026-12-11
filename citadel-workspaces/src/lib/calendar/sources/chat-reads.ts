/**
 * Reading another chat's calendar for the everything view. A chat's events are kept in that chat's
 * own install (storage is the install's, never the call's), so they are read through a binding to
 * that install, made for the read and let go after it: one at a time, so the everything view never
 * holds more than one of the page's instance slots, however many chats the member is in. The
 * kernel serves the read only to the chat's members, as it would in the chat. A chat is watched
 * without a binding: the kernel tells each member of the chat when its store changes (the install's
 * `StorageChanged` with the `scope` store), and the view reads that chat again.
 */
import type { AppInstall } from 'citadel-workspace-client-ts';
import type { GlueBound, GlueHandle } from '@/components/office/app-zone/app-zone-environment';
import type { Unsubscribe } from '@/lib/citadel-apps/host/glue-instance';
import type { AppEvent } from '@/lib/citadel-apps/sdk/generated/AppEvent';
import { onStorageChanged, type AppsPushes } from '@/lib/citadel-apps/runtime/storage-changed';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { CalendarEngine } from '../engine/calendar-engine';
import { calendarPorts } from '../ports';
import { readSource, sourceOfChange, type SourceRead } from '../read-sources';
import type { CalendarEntry } from '../store';

/** Reads one chat's events by its source id (rejecting with why it could not), and watches it for changes. */
export interface ChatReader {
  readonly read: (sourceId: string) => Promise<readonly CalendarEntry[]>;
  /** Calls `changed` each time an event in that chat's store changes; returns the unsubscribe. */
  readonly watch: (sourceId: string, changed: () => void) => Unsubscribe;
}

/** A chat whose install could not be bound: `message` says why, for a member to read. */
export class ChatUnbound extends Error {
  constructor(why: string) {
    super(why);
    this.name = 'ChatUnbound';
  }
}

/** Binds `install` (the page's runtime, for a read only). */
export type BindForRead = (install: AppInstall) => GlueHandle;

/** A reader over `chats` (source id -> the chat's install). */
export function chatReader(chats: ReadonlyMap<string, AppInstall>, bind: BindForRead, engine: CalendarEngine, pushes: AppsPushes): ChatReader {
  const read = async (sourceId: string): Promise<readonly CalendarEntry[]> => {
    const install: AppInstall | undefined = chats.get(sourceId);
    if (install === undefined) throw new ChatUnbound('the Calendar is no longer in that chat');
    const handle: GlueHandle = bind(install);
    try {
      const bound: GlueBound = await handle.ready;
      if (bound.kind === 'stopped') throw new ChatUnbound(bound.why);
      const got: SourceRead = await readSource(calendarPorts(bound.instance), engine, 'chat', WORKSPACE_ROOT_ID);
      return got.entries;
    } finally {
      await handle.close();
    }
  };
  const watch = (sourceId: string, changed: () => void): Unsubscribe => {
    const install: AppInstall | undefined = chats.get(sourceId);
    if (install === undefined) return (): void => {};
    return onStorageChanged(pushes, install.id, (event: AppEvent): void => {
      if (typeof event === 'object' && 'storage_changed' in event && sourceOfChange(event.storage_changed, WORKSPACE_ROOT_ID) === 'chat') changed();
    });
  };
  return { read, watch };
}

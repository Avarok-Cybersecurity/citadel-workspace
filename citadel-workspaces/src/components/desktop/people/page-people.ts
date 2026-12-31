/**
 * The desktop's way to the people in its windows, on a workspace page: the place's own awareness
 * relay (`DocumentsRequest::Awareness`), which the server hands only to sessions that may view the
 * place, stamped with who sent it, and never stores. A document open on the same place shares it;
 * each tells its own by how it begins (lib/desktop/people/mark.ts).
 */
import { useEffect, useMemo, useState } from 'react';
import { useOpenConversation } from '@/components/layout/sidebar/use-open-conversation';
import { errorLog } from '@/lib/debug-config';
import { pageVisibility, type BooleanSignal } from '@/lib/browser-signals';
import { isPeopleMessage } from '@/lib/desktop/people/mark';
import { HIDDEN_AFTER_MS } from '@/lib/desktop/people/pace';
import type { PeopleWire } from '@/lib/desktop/people/window-people';
import { eventEmitter } from '@/lib/event-emitter';
import { onRosterChange } from '@/lib/on-roster-change';
import { getPrivacySettings, onPrivacySettingsChanged } from '@/lib/privacy-settings';
import { shownServerLink, subscribeServerLink } from '@/lib/reconnect/server-link';
import { rosterPeerName, rosterUsername } from '@/lib/roster-peer-name';
import WorkspaceService from '@/lib/workspace-service';
import { sendHearingRefusal } from '@/lib/workspace-service/await-write-response';
import { DOCUMENTS_EVENT, type DocumentsEvent } from '@/lib/workspace-response-handler/documents-event';
import { deskClock } from '../page-clock';
import type { PeoplePort } from './people-port';

function pageWire(self: bigint): PeopleWire {
  return {
    self,
    send: (place: string, payload: Uint8Array, refused: () => void): void => {
      // The page went to another account: this one says nothing through it.
      if (WorkspaceService.currentCid !== self) return;
      sendHearingRefusal(WorkspaceService, { Documents: { Awareness: { node_id: place, payload } } }, refused)
        .catch((error: unknown): void => errorLog('Desktop', 'who is in this window was not said to the others', error));
    },
    onHeard: (listener: (place: string, from: bigint, payload: Uint8Array) => void): (() => void) => eventEmitter.on(DOCUMENTS_EVENT, (event: DocumentsEvent | undefined): void => {
      if (event === undefined || event.chatDoc !== null || !('DocumentAwareness' in event.answer)) return;
      const { node_id, from_cid, payload } = event.answer.DocumentAwareness;
      const bytes: Uint8Array = Uint8Array.from(payload);
      if (isPeopleMessage(bytes)) listener(node_id, from_cid, bytes);
    }),
    up: (): boolean => shownServerLink() === 'up',
    onLink: (listener: (up: boolean) => void): (() => void) => subscribeServerLink((): void => listener(shownServerLink() === 'up')),
  };
}

/** Whether the page is up: one the browser put away is as good as closed, until it is brought back. */
function usePageUp(): boolean {
  const [up, setUp] = useState<boolean>(true);
  useEffect((): (() => void) => {
    const away = (): void => setUp(false);
    const back = (): void => setUp(true);
    window.addEventListener('pageshow', back);
    window.addEventListener('pagehide', away);
    return (): void => { window.removeEventListener('pageshow', back); window.removeEventListener('pagehide', away); };
  }, []);
  return up;
}

const visibility: BooleanSignal = pageVisibility(document);

function usePresent(): boolean {
  const [near, setNear] = useState<boolean>(true);
  const [shows, setShows] = useState<boolean>(getPrivacySettings().showOnlineStatus);
  useEffect((): (() => void) => onPrivacySettingsChanged((): void => setShows(getPrivacySettings().showOnlineStatus)), []);
  useEffect((): (() => void) => {
    let cancel: () => void = (): void => undefined;
    const look = (): void => { cancel(); if (visibility.read()) setNear(true); else cancel = deskClock.after(HIDDEN_AFTER_MS, (): void => setNear(false)); };
    look();
    const stop: () => void = visibility.subscribe(look);
    return (): void => { stop(); cancel(); };
  }, []);
  return near && shows;
}

export const PAGE_PEOPLE: PeoplePort = {
  world: {
    clock: deskClock, random: Math.random, newSource: (): string => crypto.randomUUID(),
    // Nothing in a workspace says yet that an account is a bot's, so everyone is a person.
    whoIs: (cid: bigint) => ({ username: rosterUsername(cid), name: rosterPeerName(cid), kind: 'person' }),
  },
  onRenamed: onRosterChange,
  useWire: (account: bigint | null): PeopleWire | null => {
    const up: boolean = usePageUp();
    return useMemo((): PeopleWire | null => (account === null || !up ? null : pageWire(account)), [account, up]);
  },
  usePresent,
  useMessage: (): ((cid: bigint, username: string) => void) => {
    const open: ReturnType<typeof useOpenConversation> = useOpenConversation();
    return (cid: bigint, username: string): void => { open(cid.toString(), username).catch((error: unknown): void => errorLog('Desktop', 'the conversation was not opened from the window', error)); };
  },
};

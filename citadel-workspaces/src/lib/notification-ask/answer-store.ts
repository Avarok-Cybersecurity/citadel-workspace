/**
 * The browser's one answer about notifications (ask-record.ts), kept in IndexedDB and shared by
 * every window: answered in one is answered in all, at once over a BroadcastChannel and, for a
 * window opened later, from the stored record.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { ONBOARDING_RECORD_KEY } from '@/lib/mobile-onboarding/onboarding-store';
import { parseAskRecord, recordFromPhoneOnboarding, type AskRecord } from './ask-record';

export const ASK_RECORD_KEY: string = 'notification-ask:record';
export const ASK_CHANNEL: string = 'citadel-notification-ask';

/** Null until it has been read. */
export const askRecord: ValueStore<AskRecord | null> = createValueStore<AskRecord | null>('notification-ask', null);

export interface AskStoreIO {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  /** Null where this browser cannot tell its windows apart: each then learns on its next load. */
  channel: BroadcastChannel | null;
  now(): number;
}

let io: AskStoreIO | null = null;

/** Reads the record and follows the other windows; returns how to stop. */
export function startAskRecord(ports: AskStoreIO): () => void {
  io = ports;
  const heard = (event: MessageEvent<unknown>): void => {
    const record: AskRecord | null = parseAskRecord(event.data);
    if (record !== null) askRecord.set(record);
  };
  ports.channel?.addEventListener('message', heard);
  read(ports).then((record: AskRecord): void => {
    // An answer given or heard while the read was out is the newer word.
    if (io === ports && askRecord.get() === null) askRecord.set(record);
  }, (error: unknown): void => console.error('[notifications] the stored answer could not be read, so nothing is asked', error));
  return (): void => {
    ports.channel?.removeEventListener('message', heard);
    ports.channel?.close();
    if (io === ports) io = null;
  };
}

async function read(ports: AskStoreIO): Promise<AskRecord> {
  const stored: unknown = await ports.get(ASK_RECORD_KEY);
  if (stored !== undefined) {
    const record: AskRecord | null = parseAskRecord(stored);
    if (record !== null) return record;
    console.warn('[notifications] the stored answer is not one this build reads; asking afresh');
  }
  return recordFromPhoneOnboarding(await ports.get(ONBOARDING_RECORD_KEY), ports.now());
}

/** Applies an answer here, in the other windows, and for the next visit. */
export function answerAsk(change: (record: AskRecord, now: number) => AskRecord): void {
  const current: AskRecord | null = askRecord.get();
  // Not read, or no window layout to keep it (the bell on a page without the question): nothing to change.
  if (io === null || current === null) return;
  const next: AskRecord = change(current, io.now());
  askRecord.set(next);
  io.channel?.postMessage(next);
  io.put(ASK_RECORD_KEY, next).catch((error: unknown): void => console.error('[notifications] the answer could not be kept, so it may be asked again after a reload', error));
}

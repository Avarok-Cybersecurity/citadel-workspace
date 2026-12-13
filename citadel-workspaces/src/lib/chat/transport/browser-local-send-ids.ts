/** The browser's ids and clock for a bubble shown at Send (peer-transport `LocalSendIds`). */
import type { LocalSendIds } from './peer-transport';

export const browserLocalSendIds: LocalSendIds = {
  mintId: (): string => crypto.randomUUID(),
  now: (): number => Date.now(),
};

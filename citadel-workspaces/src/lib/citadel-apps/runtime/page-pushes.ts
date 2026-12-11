/**
 * Every apps answer the server pushes to this tab (`workspace:apps`, emitted by the workspace
 * response handler), as the runtime's ports and the Calendar's chat watches hear them.
 */
import { eventEmitter } from '@/lib/event-emitter';
import type { AppsPushes } from './storage-changed';

export const pageAppsPushes: AppsPushes = (listener: (answer: unknown) => void): (() => void) =>
  eventEmitter.on('workspace:apps', (event: { answer: unknown } | undefined): void => {
    if (event !== undefined) listener(event.answer);
  });

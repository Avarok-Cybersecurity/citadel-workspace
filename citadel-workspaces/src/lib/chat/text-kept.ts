import { createValueStore, type ValueStore } from '@/lib/value-store';

/** Whether everything typed and not sent in this window is on the device, sealed (kept-text/): closing the browser loses none of it. */
export const allTextKept: ValueStore<boolean> = createValueStore<boolean>('all-text-kept', false);

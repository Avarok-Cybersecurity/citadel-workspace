/**
 * The docked conversation's width as a person last dragged it, per device: the laptop and the
 * desktop monitor each keep their own, and every chat on the device shares it. Null until they
 * drag it: the dock then takes its share of the chat (dock-geometry.ts).
 *
 * The rules are pure over a port; dock-width-device.ts binds the port to the browser's store.
 */
import { createValueStore, type ValueStore } from '@/lib/value-store';

/** What this device stored: nothing is "not chosen"; anything but a positive width is not ours. */
export function readDockWidth(stored: unknown): number | null {
  if (stored === undefined) return null;
  if (typeof stored !== 'number') throw new Error('the docked conversation width on this device is not in the shape this client writes');
  return width(stored);
}

function width(value: number): number {
  if (!Number.isFinite(value) || value <= 0) throw new Error(`the docked conversation width is not a width: ${value}`);
  return value;
}

export interface DockWidthPort {
  readonly read: () => Promise<unknown>;
  readonly write: (width: number) => Promise<void>;
}

export interface DockWidthPreference {
  /** The chosen width; null where none is chosen (or before the device's record is read). */
  readonly store: ValueStore<number | null>;
  /** Reads the device's record, once; later calls answer the same read. */
  readonly load: () => Promise<void>;
  /** Shows the width at once and keeps it; rejects when the device did not keep it. */
  readonly change: (width: number) => Promise<void>;
}

export function createDockWidthPreference(port: DockWidthPort): DockWidthPreference {
  const store: ValueStore<number | null> = createValueStore<number | null>('doc-dock-width', null);
  let loading: Promise<void> | null = null;
  // A drag that lands before the read does is newer than the record: the read does not undo it.
  let changed: boolean = false;
  const load = (): Promise<void> => {
    loading ??= port.read().then((stored: unknown): void => { if (!changed) store.set(readDockWidth(stored)); })
      .catch((error: unknown): never => { loading = null; throw error; });
    return loading;
  };
  const change = (chosen: number): Promise<void> => {
    const kept: number = width(chosen);
    changed = true;
    store.set(kept);
    return port.write(kept);
  };
  return { store, load, change };
}

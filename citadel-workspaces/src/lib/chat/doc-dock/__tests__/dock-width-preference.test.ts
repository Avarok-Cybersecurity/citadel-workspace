import { describe, expect, it } from 'vitest';
import { createDockWidthPreference, readDockWidth, type DockWidthPort, type DockWidthPreference } from '../dock-width-preference';

/** The device's record as an in-memory port: the rules are what is tested, not IndexedDB. */
function device(stored: unknown): { port: DockWidthPort; kept: () => unknown } {
  let record: unknown = stored;
  return {
    port: { read: async (): Promise<unknown> => record, write: async (width: number): Promise<void> => { record = width; } },
    kept: (): unknown => record,
  };
}

describe('the docked conversation width this device keeps', () => {
  it('is not chosen until a width is kept', async () => {
    const preference: DockWidthPreference = createDockWidthPreference(device(undefined).port);
    await preference.load();
    expect(preference.store.get()).toBeNull();
  });

  it('reads the width kept before, as a reload would', async () => {
    const preference: DockWidthPreference = createDockWidthPreference(device(512).port);
    await preference.load();
    expect(preference.store.get()).toBe(512);
  });

  it('shows a new width at once and keeps it for the next read', async () => {
    const d: { port: DockWidthPort; kept: () => unknown } = device(undefined);
    const preference: DockWidthPreference = createDockWidthPreference(d.port);
    await preference.change(448);
    expect(preference.store.get()).toBe(448);
    expect(d.kept()).toBe(448);
    const reloaded: DockWidthPreference = createDockWidthPreference(d.port);
    await reloaded.load();
    expect(reloaded.store.get()).toBe(448);
  });

  it('lets a drag made before the read land, not the older record', async () => {
    const d: { port: DockWidthPort; kept: () => unknown } = device(400);
    const preference: DockWidthPreference = createDockWidthPreference(d.port);
    const reading: Promise<void> = preference.load();
    await preference.change(600);
    await reading;
    expect(preference.store.get()).toBe(600);
  });

  it('refuses a record that is not a width, and a width that is not one', async () => {
    expect(() => readDockWidth('wide')).toThrow();
    expect(() => readDockWidth(-4)).toThrow();
    expect(() => readDockWidth(Number.POSITIVE_INFINITY)).toThrow();
    await expect(createDockWidthPreference(device('wide').port).load()).rejects.toThrow();
    expect(() => createDockWidthPreference(device(undefined).port).change(0)).toThrow();
  });
});

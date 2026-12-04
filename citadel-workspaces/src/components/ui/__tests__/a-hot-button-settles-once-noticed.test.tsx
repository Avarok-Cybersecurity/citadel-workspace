import { describe, expect, it } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { HotButton, hotButtonSettledKey, type HotDetectionEvent, type SettledStore } from '../hot-button';

const HOT: string = 'is-hot';
const CALM: string = 'is-calm';

type MemoryStore = SettledStore & { data: Map<string, unknown> };

/** An in-memory store: the async storage contract without IndexedDB, so the button's own logic runs unmocked. */
function memoryStore(initial: Record<string, unknown>): MemoryStore {
  const data: Map<string, unknown> = new Map(Object.entries(initial));
  return {
    data,
    get: async (key: string): Promise<unknown> => data.get(key),
    put: async (key: string, value: unknown): Promise<void> => { data.set(key, value); },
  };
}

async function renderHot(event: HotDetectionEvent, store: SettledStore): Promise<HTMLElement> {
  render(
    <HotButton id="probe" store={store} detectionEvent={event} defaultState={CALM} mutatedState={HOT} asChild={false}>
      Go
    </HotButton>,
  );
  const button: HTMLElement = screen.getByRole('button', { name: 'Go' });
  await act(async (): Promise<void> => { await Promise.resolve(); });
  return button;
}

const NOTICE: Record<HotDetectionEvent, { fire: (el: HTMLElement) => void; end: (el: HTMLElement) => void }> = {
  hover: { fire: (el) => fireEvent.pointerEnter(el), end: (el) => fireEvent.pointerLeave(el) },
  focus: { fire: (el) => fireEvent.focus(el), end: (el) => fireEvent.blur(el) },
  click: { fire: (el) => fireEvent.click(el), end: (): void => undefined },
};

describe('a hot button draws attention until it is noticed, then settles for good', () => {
  for (const event of ['hover', 'focus', 'click'] as const) {
    it(`${event}: starts hot, settles after the event, and remembers it`, async () => {
      const store: MemoryStore = memoryStore({});
      const button: HTMLElement = await renderHot(event, store);
      expect(button.className).toContain(HOT);
      await act(async (): Promise<void> => { NOTICE[event].fire(button); NOTICE[event].end(button); });
      expect(button.className).toContain(CALM);
      expect(button.className).not.toContain(HOT);
      expect(store.data.get(hotButtonSettledKey('probe'))).toBe(true);
    });
  }

  it('keyboard focus counts as hover', async () => {
    const store: MemoryStore = memoryStore({});
    const button: HTMLElement = await renderHot('hover', store);
    await act(async (): Promise<void> => { fireEvent.focus(button); fireEvent.blur(button); });
    expect(button.className).toContain(CALM);
    expect(store.data.get(hotButtonSettledKey('probe'))).toBe(true);
  });

  it('stays settled on the next visit', async () => {
    const button: HTMLElement = await renderHot('hover', memoryStore({ [hotButtonSettledKey('probe')]: true }));
    expect(button.className).toContain(CALM);
    expect(button.className).not.toContain(HOT);
  });

  it('a different event does not settle it', async () => {
    const store: MemoryStore = memoryStore({});
    const button: HTMLElement = await renderHot('click', store);
    await act(async (): Promise<void> => { fireEvent.pointerEnter(button); fireEvent.pointerLeave(button); });
    expect(button.className).toContain(HOT);
    expect(store.data.has(hotButtonSettledKey('probe'))).toBe(false);
  });

  it('keeps each button separate by its id', () => {
    expect(hotButtonSettledKey('a')).not.toBe(hotButtonSettledKey('b'));
  });
});

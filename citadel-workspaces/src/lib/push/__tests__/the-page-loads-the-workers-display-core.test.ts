/**
 * The page reads the same display core the service worker imports (lib/push/wake-display.ts):
 * one script element for the served file, loaded once; a failed load is said and tried again;
 * and a file that is not the core is not read as one.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { coreOf, loadWakeDisplay, WAKE_DISPLAY_SRC, type WakeDisplayCore } from '../wake-display';
import { wakeDisplayScope } from './wake-display-real';

const scripts = (): HTMLScriptElement[] => [...document.head.querySelectorAll<HTMLScriptElement>('script')].filter((s: HTMLScriptElement) => s.getAttribute('src') === WAKE_DISPLAY_SRC);

afterEach(() => { for (const s of scripts()) s.remove(); });

describe('the page\'s display core', () => {
  it('is the file the worker imports', () => {
    const worker: string = readFileSync(resolve(__dirname, '../../../../public/push-sw.js'), 'utf8');
    expect(worker).toContain(`'${WAKE_DISPLAY_SRC}'`);
  });

  it('loads with one script element, once, and failed loads are tried again', async () => {
    const scope: Record<string, unknown> = {};
    const failed: Promise<WakeDisplayCore> = loadWakeDisplay(document, scope);
    expect(loadWakeDisplay(document, scope)).toBe(failed);
    expect(scripts()).toHaveLength(1);
    scripts()[0].onerror?.(new Event('error'));
    await expect(failed).rejects.toThrow('could not be loaded');

    const loaded: Promise<WakeDisplayCore> = loadWakeDisplay(document, scope);
    expect(scripts()).toHaveLength(2);
    Object.assign(scope, wakeDisplayScope());
    scripts()[1].onload?.(new Event('load'));
    const core: WakeDisplayCore = await loaded;
    expect(core.render(null, null).body).toBe('Something new is waiting');
    expect(await loadWakeDisplay(document, scope)).toBe(core);
    expect(scripts()).toHaveLength(2);
  });

  it('does not read a file that is not the core', () => {
    expect(() => coreOf({})).toThrow('did not load');
    expect(() => coreOf({ CitadelWakeDisplay: { render: (): null => null } })).toThrow('missing isRules');
  });
});

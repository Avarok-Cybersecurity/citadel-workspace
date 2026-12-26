/**
 * The page-side answer runs here in jsdom, as Playwright runs it in a page: once, before anything
 * mounts. One observer for the whole file, as in a page; each test mounts and removes its own DOM.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { Browser, BrowserContext } from 'playwright';
import { answerNewFeaturesOnMount, openContext, openContextShowingNewFeatures } from '../test-context.js';

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Mounts `html` and counts clicks on every `slideshow-skip` inside it. */
function mount(html: string): { presses: () => number; root: HTMLElement } {
  const root: HTMLElement = document.createElement('div');
  root.innerHTML = html;
  let presses = 0;
  root.addEventListener('click', (event: Event) => {
    if ((event.target as HTMLElement).dataset.testid === 'slideshow-skip') presses += 1;
  });
  document.body.appendChild(root);
  return { presses: () => presses, root };
}

const SLIDESHOW = '<div role="dialog" data-testid="new-features-modal" data-state="open"><button data-testid="slideshow-skip">Skip</button></div>';

describe('answerNewFeaturesOnMount', () => {
  beforeAll(() => { answerNewFeaturesOnMount(); });

  it('presses Skip when the slideshow mounts', async () => {
    const { presses, root } = mount(SLIDESHOW);
    await settle();
    expect(presses()).toBeGreaterThanOrEqual(1);
    root.remove();
  });

  it('presses Skip when the button arrives after the slideshow', async () => {
    const { presses, root } = mount('<div role="dialog" data-testid="new-features-modal" data-state="open"></div>');
    await settle();
    expect(presses()).toBe(0);
    const skip: HTMLButtonElement = document.createElement('button');
    skip.dataset.testid = 'slideshow-skip';
    root.querySelector('[data-testid="new-features-modal"]')?.appendChild(skip);
    await settle();
    expect(presses()).toBeGreaterThanOrEqual(1);
    root.remove();
  });

  it('leaves a slideshow that is already closing alone', async () => {
    const { presses, root } = mount(SLIDESHOW.replace('data-state="open"', 'data-state="closed"'));
    await settle();
    expect(presses()).toBe(0);
    root.remove();
  });

  it('never presses a Skip outside the slideshow', async () => {
    const { presses, root } = mount('<div role="dialog"><button data-testid="slideshow-skip">Skip</button></div>');
    await settle();
    expect(presses()).toBe(0);
    root.remove();
  });
});

/** A browser whose contexts record the init scripts they are given. */
function recordingBrowser(): { browser: Browser; scripts: unknown[] } {
  const scripts: unknown[] = [];
  const context = { addInitScript: async (script: unknown): Promise<void> => { scripts.push(script); } } as unknown as BrowserContext;
  const browser = { newContext: async (): Promise<BrowserContext> => context } as unknown as Browser;
  return { browser, scripts };
}

describe('openContext', () => {
  it('installs the answer in the context it opens', async () => {
    const { browser, scripts } = recordingBrowser();
    await openContext(browser);
    expect(scripts).toEqual([answerNewFeaturesOnMount]);
  });

  it('leaves the slideshow up only where asked', async () => {
    const { browser, scripts } = recordingBrowser();
    await openContextShowingNewFeatures(browser);
    expect(scripts).toEqual([]);
  });
});

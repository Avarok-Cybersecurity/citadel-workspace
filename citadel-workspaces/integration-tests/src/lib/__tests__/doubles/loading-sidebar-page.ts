/**
 * A page whose hierarchy sidebar is not drawn until `readyAfterMs` have passed, as after a
 * reload on a slow runner, and then holds one office, `office`, whose row is
 * drawn without the search's help. Playwright's Page cannot exist under vitest;
 * this fakes only the locator calls focused-tree.ts makes, keyed by the
 * selector each call builds, against the fake clock.
 */
import type { Page } from 'playwright';

const POLL_MS = 50;

export interface SidebarScript {
  /** How long after the page is made the sidebar (the tree and its rows) appears; Infinity for never. */
  readonly readyAfterMs: number;
  /** The office whose row is drawn, or null for a workspace without it. */
  readonly office: string | null;
}

interface FakeLocator {
  readonly key: string;
  waitFor(opts: { state?: 'visible' | 'hidden'; timeout: number }): Promise<void>;
  isVisible(): Promise<boolean>;
  click(): Promise<void>;
  fill(value: string): Promise<void>;
  getAttribute(name: string): Promise<string | null>;
  evaluateAll(): Promise<string[]>;
  first(): FakeLocator;
  and(other: FakeLocator): FakeLocator;
  or(other: FakeLocator): FakeLocator;
  locator(selector: string): FakeLocator;
  getByRole(role: string, opts?: { name?: string }): FakeLocator;
  getByTestId(id: string): FakeLocator;
  page(): Page;
}

export function loadingSidebarPage(script: SidebarScript): Page {
  const state = { filterOpen: false, filled: false, selected: false };
  const readyAt: number = Date.now() + script.readyAfterMs;
  const ready = (): boolean => Date.now() >= readyAt;
  const isRow = (key: string): boolean => script.office !== null && key.includes(`treeitem[${script.office}]`);
  const visible = (key: string): boolean => {
    if (!ready()) return false;
    if (key.includes(' | ')) return key.split(' | ').some(visible);
    if (key === 'tree[Workspace hierarchy]') return true;
    if (key === 'testid=search-dialog' || key === 'testid=search-input') return state.filterOpen;
    if (isRow(key)) return !key.includes('aria-selected') || state.selected;
    return false;
  };

  const make = (key: string): FakeLocator => {
    const self: FakeLocator = {
      key,
      waitFor: ({ state: want = 'visible', timeout }) =>
        new Promise<void>((resolve, reject) => {
          const until: number = Date.now() + timeout;
          const poll = (): void => {
            if (visible(key) === (want === 'visible')) resolve();
            else if (Date.now() >= until) reject(new Error(`timeout ${timeout}ms waiting for ${key} ${want}`));
            else setTimeout(poll, POLL_MS);
          };
          poll();
        }),
      isVisible: async () => visible(key),
      click: async () => {
        if (!visible(key)) throw new Error(`click on ${key}, which is not on screen`);
        if (isRow(key)) state.selected = true;
      },
      fill: async () => {
        state.filled = true;
      },
      getAttribute: async (name: string) => (name === 'data-testid' && isRow(key) ? 'tree-node-office-1' : null),
      evaluateAll: async () => [],
      first: () => self,
      and: (other: FakeLocator) => make(`${key} & ${other.key}`),
      or: (other: FakeLocator) => make(`${key} | ${other.key}`),
      locator: (selector: string) => make(`${key} >> ${selector}`),
      getByRole: (role: string, opts?: { name?: string }) => make(`${key} >> ${role}[${opts?.name ?? ''}]`),
      getByTestId: (id: string) => make(`testid=${id}`),
      page: () => fakePage,
    };
    return self;
  };

  // The search opens with its shortcut and closes with Escape, as in the app.
  const keyboard = {
    press: async (keys: string): Promise<void> => {
      if (!ready()) return;
      if (keys === 'Control+k') Object.assign(state, { filterOpen: !state.filterOpen, filled: false });
      else if (keys === 'Escape') state.filterOpen = false;
    },
  };

  const fakePage: Page = {
    keyboard,
    getByTestId: (id: string) => make(`testid=${id}`),
    getByRole: (role: string, opts?: { name?: string }) => make(`${role}[${opts?.name ?? ''}]`),
    locator: (selector: string) => make(selector),
  } as unknown as Page;
  return fakePage;
}

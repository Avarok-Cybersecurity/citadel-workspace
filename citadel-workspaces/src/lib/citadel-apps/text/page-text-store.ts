/** A field an app shows on this page, over the page's clock. */
import { TextStore } from './text-store';

export const pageTextStore = (): TextStore => new TextStore(crypto.randomUUID(), {
  now: (): number => performance.now(),
  after: (ms: number, run: () => void): (() => void) => { const timer: ReturnType<typeof setTimeout> = setTimeout(run, ms); return (): void => clearTimeout(timer); },
}, (what: string, detail: unknown): void => console.error(what, detail));

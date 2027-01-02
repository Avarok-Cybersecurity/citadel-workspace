/** What an app's worker and this page's browser said, as figures. Pure. */
import type { AppUse, AppUses } from '@/lib/citadel-apps/host/app-meters';
import { is, sumOf, UNMEASURED, WAITING, type Figure } from './figure';
import type { Figures } from './rows';

const memoryOf = ({ memory }: AppUse): Figure => (memory === null ? WAITING : is(memory));
/** The page's own script memory, by its browser's estimate; null where it does not say. */
export const pageMemory = (heap: number | null): Figure => (heap === null ? UNMEASURED : is(heap, 'about'));

/** What the app drawn as `key` takes; `apps` is null before the first answers. Its memory never shrinks while it runs, so what it holds is the most it held. */
export function takenBy(apps: AppUses | null, key: string): Partial<Figures> {
  const use: AppUse | undefined = apps?.get(key);
  if (apps !== null && use === undefined) return {};
  const memory: Figure = use === undefined ? WAITING : memoryOf(use);
  return { mem: memory, peak: memory };
}

/** The apps and the page that runs them. */
export const memoryTogether = (apps: AppUses | null, heap: number | null): Figure => sumOf([pageMemory(heap), ...[...apps?.values() ?? []].map(memoryOf)]);

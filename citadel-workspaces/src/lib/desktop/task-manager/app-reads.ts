/** What an app's worker and this page's browser said, as figures. Pure. */
import type { AppUse, AppUses } from '@/lib/citadel-apps/host/app-meters';
import { is, sumOf, UNMEASURED, WAITING, type Figure } from './figure';
import type { Figures } from './rows';

const memoryOf = ({ memory }: AppUse): Figure => (memory === null ? WAITING : is(memory));
/** The page's own script memory, by its browser's estimate; null where it does not say. */
export const pageMemory = (heap: number | null): Figure => (heap === null ? UNMEASURED : is(heap, 'about'));
/** What is known of the page's own share of a core: the time this window takes; null before its second round. */
export const pageCpu = (cost: number | null): Figure => (cost === null ? WAITING : is(cost, 'least'));

/** From here on an app is said not to answer. The host ends its call soon after (host/limits.ts, computeBudgetMs). */
export const NOT_ANSWERING_FROM_MS: number = 1000;
/** For how many seconds an app has not answered; null for one that answers. */
export const silentFor = (use: AppUse | undefined): number | null => (use === undefined || use.silentMs < NOT_ANSWERING_FROM_MS ? null : Math.floor(use.silentMs / 1000));

/** Of one core. A worker that answers nothing is inside a call, and has been all along. */
const cpuOf = (use: AppUse): Figure => (silentFor(use) !== null ? is(100) : use.cpu === null ? WAITING : is(use.cpu));

/** What the app drawn as `key` takes; `apps` is null before the first answers. Its memory never shrinks while it runs, so what it holds is the most it held. */
export function takenBy(apps: AppUses | null, key: string): Partial<Figures> {
  const use: AppUse | undefined = apps?.get(key);
  if (apps !== null && use === undefined) return {};
  const memory: Figure = use === undefined ? WAITING : memoryOf(use);
  if (use === undefined) return { mem: memory, peak: memory, cpu: WAITING, cput: WAITING };
  const inCall: number | null = silentFor(use);
  return {
    mem: memory, peak: memory,
    cpu: cpuOf(use),
    cput: use.busyMs === null ? WAITING : is(use.busyMs + (inCall === null ? 0 : use.silentMs)),
  };
}

/** The apps and the page that runs them. */
export const memoryTogether = (apps: AppUses | null, heap: number | null): Figure => sumOf([pageMemory(heap), ...[...apps?.values() ?? []].map(memoryOf)]);
/** The same of one core's time. */
export const cpuTogether = (apps: AppUses | null, cost: number | null): Figure => sumOf([pageCpu(cost), ...[...apps?.values() ?? []].map(cpuOf)]);

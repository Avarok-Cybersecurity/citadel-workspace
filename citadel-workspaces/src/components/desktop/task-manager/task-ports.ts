/** Everything the Task Manager reads from the world, handed to it: what this computer, this page and the person's storage say, and when its window is seen. */
import type { MachineAnswer } from '@/lib/about/watch-machine';
import type { BooleanSignal } from '@/lib/browser-signals';
import type { SamplerPorts } from '@/lib/desktop/task-manager/sampler';
import type { StorageNow } from '@/lib/desktop/task-manager/pages';

export interface StorageRead { readonly now: StorageNow; /** In bytes; null for a file that is not there, or not known. */ readonly sizeOf: (path: string) => number | null }
export interface TaskPorts extends SamplerPorts {
  readonly shown: (element: Element) => BooleanSignal;
  readonly machine: () => Promise<MachineAnswer>;
  /** The page's own clock for short spans, in ms. */
  readonly stopwatch: () => number;
  /** The script memory of this page as its browser estimates it, in bytes; null where it does not say. */
  readonly heap: () => number | null;
  /** A hook: the person's storage on the workspace's server, followed as it changes. */
  readonly useStorage: (account: bigint | null) => StorageRead;
}

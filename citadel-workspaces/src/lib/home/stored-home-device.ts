/** The tab's stored home page (stored-home.ts), fed by the workspace's events. */
import { eventEmitter } from '@/lib/event-emitter';
import { errorLog } from '@/lib/debug-config';
import { armLoadingDeadline, cancelLoadingDeadline } from '@/lib/loading-flag-timeout';
import WorkspaceService from '@/lib/workspace-service';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import type { DomainNode } from '@/components/layout/sidebar/tree-node-types';
import { createStoredHome, type HomeContentUpdate, type StoredHomeStore } from './stored-home';

const DEADLINE: string = 'home-page';

export const storedHome: StoredHomeStore = createStoredHome({
  read: (): Promise<void> => WorkspaceService.getNode(WORKSPACE_ROOT_ID),
  arm: (overdue: () => void): void => armLoadingDeadline(DEADLINE, overdue),
  disarm: (): void => cancelLoadingDeadline(DEADLINE),
  log: (message: string, error: unknown): void => errorLog('StoredHome', message, error),
});

eventEmitter.on('server:capabilities:loaded', (answer: { storesHomePage: boolean }): void => storedHome.capabilities(answer.storesHomePage));
eventEmitter.on('node:loaded', ({ node }: { node: DomainNode }): void => storedHome.loaded(node));
eventEmitter.on('node:content-updated', (update: HomeContentUpdate): void => storedHome.updated(update));

/**
 * The app's recent-documents store: the agent's LocalDB, the browser's Web Locks, the wall clock.
 * Kept apart from recent-store.ts so the store's rules import no session singleton.
 */
import { agentLocalDb } from '@/lib/host-ports/agent-local-db';
import { webLocks } from '@/lib/storage/web-locks';
import { chatRecentStore, type RecentStore } from './recent-store';

export const agentRecentStore: RecentStore = chatRecentStore({ db: agentLocalDb, locks: webLocks(), now: (): number => Date.now() });

/**
 * The persistence lane's half of onboarding's "keep my data" step (lane-seams.ts): asks the
 * browser to keep this site's storage, which holds the in-page agent's accounts and sessions
 * (docs/IN-PAGE-AGENT.md in citadel-internal-service, "Storage").
 *
 * The asking itself is the client's `requestPersistentStorage`; this names its answer in
 * onboarding's terms. `refused` is the state the UI warns about: the browser may clear the
 * store under storage pressure, and the person would have to sign in again.
 */
import {
  requestPersistentStorage,
  type PersistenceSurface,
  type StoragePersistence,
} from 'citadel-internal-service-wasm-client/agent-store';
import type { PersistentStorageOutcome, RequestPersistentStorage } from '@/lib/mobile-onboarding/lane-seams';

const OUTCOME: Readonly<Record<StoragePersistence, PersistentStorageOutcome>> = {
  persistent: 'persisted',
  may_be_evicted: 'refused',
  unsupported: 'unsupported',
};

export function persistenceOutcome(persistence: StoragePersistence): PersistentStorageOutcome {
  return OUTCOME[persistence];
}

/** The seam over `storage` (the page's `navigator.storage`). */
export function persistentStorageSeam(storage: PersistenceSurface): RequestPersistentStorage {
  return async (): Promise<PersistentStorageOutcome> => persistenceOutcome(await requestPersistentStorage(storage));
}

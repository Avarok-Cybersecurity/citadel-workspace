/**
 * The removed-contacts notice (RemovedContactsDialog.tsx), as a chunk loaded after the landing
 * page: it reads what is pending when it mounts (use-removed-contacts.ts), so a removal reported
 * before it loads is still shown.
 */
import { lazy, type LazyExoticComponent } from 'react';
import type { RemovedContactsDialog } from './RemovedContactsDialog';

export const LazyRemovedContactsDialog: LazyExoticComponent<typeof RemovedContactsDialog> = lazy(() =>
  import('./RemovedContactsDialog').then((m) => ({ default: m.RemovedContactsDialog })));

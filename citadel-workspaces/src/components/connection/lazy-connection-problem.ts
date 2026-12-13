/**
 * The connection dialog's body (ConnectionProblem.tsx), as a chunk loaded when a dialog first
 * opens: the retry dialog's and the unasked permission-denied one's.
 */
import { lazy, type LazyExoticComponent } from 'react';
import type { ConnectionProblem } from './ConnectionProblem';

export const LazyConnectionProblem: LazyExoticComponent<typeof ConnectionProblem> = lazy(() =>
  import('./ConnectionProblem').then((m) => ({ default: m.ConnectionProblem })));

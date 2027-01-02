/** The start bars there are. Each is a chunk of its own (arrangement and stylesheet), fetched when it is the one chosen and not before. */
import type { BarId } from '@/lib/desktop/bars/bar-spec';
import type { StartBar } from './start-bar';

const LOADERS: { readonly [K in BarId]: () => Promise<StartBar> } = {
  baseline: (): Promise<StartBar> => import('./baseline').then((m): StartBar => m.BASELINE),
  sill: (): Promise<StartBar> => import('./sill').then((m): StartBar => m.SILL),
  islands: (): Promise<StartBar> => import('./islands').then((m): StartBar => m.ISLANDS),
  filament: (): Promise<StartBar> => import('./filament').then((m): StartBar => m.FILAMENT),
  shelf: (): Promise<StartBar> => import('./shelf').then((m): StartBar => m.SHELF),
};

export const loadBar = (id: BarId): Promise<StartBar> => LOADERS[id]();

/**
 * The looks there are. Each is a chunk of its own (chrome and stylesheet), fetched when it is the
 * one chosen and not before; the descriptions of all three (data, for the picker's previews) are
 * another, fetched when the picker opens.
 */
import type { LookId, LookSpec } from '@/lib/desktop/looks/look-spec';
import type { DeskLook } from './desk-look';

const LOADERS: { readonly [K in LookId]: () => Promise<DeskLook> } = {
  classic: (): Promise<DeskLook> => import('./classic').then((m): DeskLook => m.CLASSIC_LOOK),
  ledge: (): Promise<DeskLook> => import('./ledge').then((m): DeskLook => m.LEDGE_LOOK),
  altitude: (): Promise<DeskLook> => import('./altitude').then((m): DeskLook => m.ALTITUDE_LOOK),
};

export const loadLook = (id: LookId): Promise<DeskLook> => LOADERS[id]();
export const loadLookSpecs = (): Promise<{ readonly [K in LookId]: LookSpec }> => import('@/lib/desktop/looks/builtin').then((m) => m.BUILT_IN_LOOKS);

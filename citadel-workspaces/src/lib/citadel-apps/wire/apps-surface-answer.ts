/**
 * `SurfaceChoices`: the surfaces installers turned off, per install. A choice this version cannot
 * read is left out (that install then shows every declared surface), and a surface name it does
 * not know is dropped from a choice, never the answer.
 */
import type { AppSurface, SurfaceChoice } from 'citadel-workspace-client-ts';
import { SURFACES } from '../manifest/manifest-shape';
import { exactly, isString, isStrings, keptOf, single } from './install-shape';

export type SurfaceAnswer = { kind: 'surface-choices'; choices: SurfaceChoice[] };

const isSurface = (v: unknown): v is AppSurface => isString(v) && (SURFACES as readonly string[]).includes(v);
const isWireChoice = (v: unknown): v is { install_id: string; surfaces: string[] } => exactly(v, { install_id: isString, surfaces: isStrings });

export function readSurfaceAnswer(payload: unknown): SurfaceAnswer | null {
  if (!single(payload, 'SurfaceChoices', (x: unknown) => exactly(x, { choices: Array.isArray }))) return null;
  const list: unknown[] = (payload as { SurfaceChoices: { choices: unknown[] } }).SurfaceChoices.choices;
  const choices: SurfaceChoice[] = keptOf(list, isWireChoice)
    .map((c: { install_id: string; surfaces: string[] }): SurfaceChoice => ({ install_id: c.install_id, surfaces: c.surfaces.filter(isSurface) }))
    .filter((c: SurfaceChoice): boolean => c.surfaces.length > 0);
  return { kind: 'surface-choices', choices };
}

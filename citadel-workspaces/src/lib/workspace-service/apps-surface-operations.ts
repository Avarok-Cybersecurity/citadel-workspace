/**
 * The surfaces installers turned off (`ListSurfaceChoices`), by install id. An install missing
 * from the map has every surface its manifest declares (surfaces.ts `surfacesOn`).
 */
import type { AppSurface, SurfaceChoice } from 'citadel-workspace-client-ts';
import { ask, type AppsResult, type AppsTransport } from './apps-operations';

export type SurfaceChoices = ReadonlyMap<string, readonly AppSurface[]>;

export const listSurfaceChoices = (t: AppsTransport): Promise<AppsResult<SurfaceChoices>> =>
  ask(t, 'ListSurfaceChoices', 'surface-choices', (): boolean => true,
    (a: { choices: SurfaceChoice[] }): SurfaceChoices => new Map(a.choices.map((c: SurfaceChoice): [string, readonly AppSurface[]] => [c.install_id, c.surfaces])));

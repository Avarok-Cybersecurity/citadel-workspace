/** The three built-in looks' descriptions: data only, a few kB together. Their shells and stylesheets load apart (components/desktop/looks). */
import type { LookId, LookSpec } from '../look-spec';
import { ALTITUDE_SPEC } from './altitude';
import { CLASSIC_SPEC } from './classic';
import { LEDGE_SPEC } from './ledge';

export const BUILT_IN_LOOKS: { readonly [K in LookId]: LookSpec } = { classic: CLASSIC_SPEC, ledge: LEDGE_SPEC, altitude: ALTITUDE_SPEC };

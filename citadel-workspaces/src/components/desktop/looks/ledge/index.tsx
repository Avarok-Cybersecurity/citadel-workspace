/**
 * Ledge: the windows everyone knows on calm frames. Its
 * description is lib/desktop/looks/builtin/ledge.ts; what is here is its chrome and its stylesheet.
 */
import './ledge.css';
import { LEDGE_SPEC } from '@/lib/desktop/looks/builtin/ledge';
import type { DeskLook } from '../desk-look';

export const LEDGE_LOOK: DeskLook = { spec: LEDGE_SPEC, Backdrop: null };

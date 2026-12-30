/**
 * Ledge: the windows everyone knows on calm frames, a taskbar grouped by task, and Tidy. Its
 * description is lib/desktop/looks/builtin/ledge.ts; what is here is its chrome and its stylesheet.
 */
import './ledge.css';
import { LEDGE_SPEC } from '@/lib/desktop/looks/builtin/ledge';
import type { DeskLook } from '../desk-look';
import { LedgeBar, LedgePath } from './LedgeBar';

export const LEDGE_LOOK: DeskLook = { spec: LEDGE_SPEC, Above: LedgePath, Below: LedgeBar, Backdrop: null, Beyond: null };

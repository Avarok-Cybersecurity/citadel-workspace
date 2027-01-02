/**
 * Altitude: soft, see-through windows over contour lines and a dock. Its description is lib/desktop/looks/builtin/altitude.ts; what is here is its chrome
 * and its stylesheet.
 */
import './altitude.css';
import { ALTITUDE_SPEC } from '@/lib/desktop/looks/builtin/altitude';
import type { DeskLook } from '../desk-look';
import { Contours, Dock } from './Altitude';

export const ALTITUDE_LOOK: DeskLook = { spec: ALTITUDE_SPEC, Below: Dock, Backdrop: Contours };

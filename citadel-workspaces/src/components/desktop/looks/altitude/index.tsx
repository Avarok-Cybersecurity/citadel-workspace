/**
 * Altitude: soft, see-through windows over contour lines, a dock, and the map of desktops one
 * zoom out. Its description is lib/desktop/looks/builtin/altitude.ts; what is here is its chrome
 * and its stylesheet.
 */
import './altitude.css';
import { ALTITUDE_SPEC } from '@/lib/desktop/looks/builtin/altitude';
import type { DeskLook } from '../desk-look';
import { Contours, Dock, TopBar } from './Altitude';
import { MapView } from './MapView';

export const ALTITUDE_LOOK: DeskLook = { spec: ALTITUDE_SPEC, Above: TopBar, Below: Dock, Backdrop: Contours, Beyond: MapView };

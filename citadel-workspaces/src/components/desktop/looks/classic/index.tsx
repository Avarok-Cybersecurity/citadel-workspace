/**
 * The classic look: windows with gradient title bars over a ground of icons, a taskbar and a
 * two-column Start menu. Its description is lib/desktop/looks/builtin/classic.ts; what is here is
 * its chrome and its stylesheet.
 */
import './classic.css';
import { CLASSIC_SPEC } from '@/lib/desktop/looks/builtin/classic';
import type { DeskLook } from '../desk-look';
import { Taskbar } from './Taskbar';

export const CLASSIC_LOOK: DeskLook = { spec: CLASSIC_SPEC, Above: null, Below: Taskbar, Backdrop: null, Beyond: null };

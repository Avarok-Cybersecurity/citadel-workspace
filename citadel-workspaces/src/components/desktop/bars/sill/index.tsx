/** Sill, loaded: its description is lib/desktop/bars/builtin/sill.ts; what is here is its arrangement and its stylesheet. */
import '../parts/parts.css';
import '../pairs.css';
import './sill.css';
import { SILL_BAR } from '@/lib/desktop/bars/builtin/sill';
import { PhoneFoot } from '../parts/PhoneFoot';
import type { StartBar } from '../start-bar';
import { Sill } from './Sill';

export const SILL: StartBar = { spec: SILL_BAR, Bar: Sill, Foot: PhoneFoot };

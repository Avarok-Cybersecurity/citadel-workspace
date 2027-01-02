/** Filament, loaded: its description is lib/desktop/bars/builtin/filament.ts; what is here is its arrangement and its stylesheet. */
import '../parts/parts.css';
import '../pairs.css';
import './filament.css';
import { FILAMENT_BAR } from '@/lib/desktop/bars/builtin/filament';
import { PhoneFoot } from '../parts/PhoneFoot';
import type { StartBar } from '../start-bar';
import { Filament } from './Filament';

export const FILAMENT: StartBar = { spec: FILAMENT_BAR, Bar: Filament, Foot: PhoneFoot };

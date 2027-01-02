/** Islands, loaded: its description is lib/desktop/bars/builtin/islands.ts; what is here is its arrangement and its stylesheet. */
import '../parts/parts.css';
import '../pairs.css';
import './islands.css';
import { ISLANDS_BAR } from '@/lib/desktop/bars/builtin/islands';
import { PhoneFoot } from '../parts/PhoneFoot';
import type { StartBar } from '../start-bar';
import { Islands } from './Islands';

export const ISLANDS: StartBar = { spec: ISLANDS_BAR, Bar: Islands, Foot: PhoneFoot };

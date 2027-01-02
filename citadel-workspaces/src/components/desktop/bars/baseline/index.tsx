/** Baseline, loaded: its description is lib/desktop/bars/builtin/baseline.ts; what is here is its arrangement and its stylesheet. */
import '../parts/parts.css';
import '../pairs.css';
import './baseline.css';
import { BASELINE_BAR } from '@/lib/desktop/bars/builtin/baseline';
import { PhoneFoot } from '../parts/PhoneFoot';
import type { StartBar } from '../start-bar';
import { Baseline } from './Baseline';

export const BASELINE: StartBar = { spec: BASELINE_BAR, Bar: Baseline, Foot: PhoneFoot };

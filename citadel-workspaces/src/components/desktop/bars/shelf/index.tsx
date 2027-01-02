/** Shelf, loaded: its description is lib/desktop/bars/builtin/shelf.ts; what is here is its arrangement, its pictures and its stylesheet. */
import '../parts/parts.css';
import '../pairs.css';
import './shelf.css';
import { SHELF_BAR } from '@/lib/desktop/bars/builtin/shelf';
import { PhoneFoot } from '../parts/PhoneFoot';
import type { StartBar } from '../start-bar';
import { Shelf } from './Shelf';

export const SHELF: StartBar = { spec: SHELF_BAR, Bar: Shelf, Foot: PhoneFoot };

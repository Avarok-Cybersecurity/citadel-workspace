/**
 * The conversation's seen-by rows, for the transcript to read without threading a prop through every
 * list. Null where the conversation reports nobody's reading (a direct chat keeps its tick).
 */
import { createContext, type Context } from 'react';
import type { SeenByPort } from '@/lib/chat/seen-by/seen-by-store';

export const SeenByContext: Context<SeenByPort | null> = createContext<SeenByPort | null>(null);

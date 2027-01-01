/** The people in a window, as its frame hands them to what is inside. Null outside a window: a tab of a page, or a card. */
import { createContext, useContext, useSyncExternalStore } from 'react';
import type { PeopleStore, WindowPerson } from '@/lib/desktop/people/window-people';

const WindowPeopleContext: React.Context<PeopleStore | null> = createContext<PeopleStore | null>(null);
export const WindowPeopleProvider: React.Provider<PeopleStore | null> = WindowPeopleContext.Provider;
export const useWindowPeopleStore = (): PeopleStore | null => useContext(WindowPeopleContext);
export const usePeopleIn = (store: PeopleStore): readonly WindowPerson[] => useSyncExternalStore(store.subscribe, store.get);

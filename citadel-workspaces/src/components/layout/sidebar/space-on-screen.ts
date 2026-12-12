/**
 * Whether the page on screen is a space. The tree always keeps a place (the space last opened, or
 * the workspace), but that place is only "where you are" while a space's page is what is drawn:
 * on Settings or Messages the tree stays put and marks no row.
 *
 * Provided by the signed-in sidebar from the address (HierarchySidebar). True where nothing
 * provides it: a tree drawn on its own is a tree of the page it is on.
 */
import { createContext, useContext, type Context } from 'react';

export const SpaceOnScreen: Context<boolean> = createContext<boolean>(true);

export const useSpaceOnScreen = (): boolean => useContext(SpaceOnScreen);

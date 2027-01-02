/**
 * The icons only the Desktop, its tab and a pane's full screen control draw. They are imported
 * from here, not from lucide-react, so the build can tell them apart: vite.config.ts reads this
 * list (src/build/lazy-icons.ts) and puts them in their own chunk, which loads with a space
 * instead of in the icon chunk every page downloads first. An icon another surface also draws
 * belongs in neither: import it from lucide-react as usual. check-bundle-budget.mjs fails if this
 * chunk reaches the landing page.
 */
export { ArrowDownAZ, ArrowDownUp, ArrowUpRight, BoxSelect, Columns3, CornerDownLeft, FilePlus2, FolderTree, Minimize, Monitor, MonitorUp, PanelLeft, Pin, Power, SquareActivity, StickyNote, Store } from 'lucide-react';

/**
 * The icons only the network path dialog and the Network settings section draw. Imported from here,
 * not from lucide-react, so vite.config.ts (src/build/lazy-icons.ts) can put them in a chunk that
 * loads with those surfaces instead of in the icon chunk every page downloads first. An icon
 * another surface also draws belongs in neither: import it from lucide-react as usual.
 * check-bundle-budget.mjs fails if this chunk reaches the landing page.
 */
export { Cloud, HeartHandshake, Monitor, Pin, Repeat, Waypoints } from 'lucide-react';

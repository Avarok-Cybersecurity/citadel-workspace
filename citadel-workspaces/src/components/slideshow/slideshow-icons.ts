/**
 * The icons only the slideshow draws. Imported from here, not from lucide-react, so vite.config.ts
 * (src/build/lazy-icons.ts) puts them in a chunk that loads with the slideshow instead of in the icon
 * chunk every page downloads first. An icon another surface also draws belongs in neither: import it
 * from lucide-react as usual. check-bundle-budget.mjs fails if this chunk reaches the landing page.
 */
export { Pause, Play } from 'lucide-react';

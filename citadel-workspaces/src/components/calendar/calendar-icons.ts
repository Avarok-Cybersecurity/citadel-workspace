/**
 * The icons only the Calendar draws. They are imported from here, not from lucide-react, so the
 * build can tell them apart: vite.config.ts reads this list (src/build/lazy-icons.ts) and puts
 * them in their own chunk, which loads with the Calendar instead of in the icon chunk every page
 * downloads first. An icon another surface also draws belongs in neither: import it from
 * lucide-react as usual. check-bundle-budget.mjs fails if this chunk reaches the landing page.
 */
export { CalendarPlus, CalendarRange, FileDown, FileUp, Globe2, MapPin, SlidersHorizontal, Sunrise, Sunset } from 'lucide-react';

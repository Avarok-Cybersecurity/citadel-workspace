import type { Config } from "tailwindcss";
import landing, { CALENDAR_SOURCES } from "./tailwind.config";

/**
 * The Calendar's stylesheet (components/calendar/calendar.css): the app's theme over the
 * Calendar's sources only. Rules the landing stylesheet already has are dropped from it
 * (scripts/lib/drop-landing-rules.mjs), so loading it adds classes and never re-declares one.
 */
export default { ...landing, content: [CALENDAR_SOURCES] } satisfies Config;

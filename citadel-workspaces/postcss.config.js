import { fileURLToPath } from 'node:url';
import autoprefixer from 'autoprefixer';
import { deferredPlan, dropLandingRules, plannedTailwind } from './scripts/lib/lazy-stylesheet.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

// The Calendar's classes load with it, not on every page (scripts/lib/lazy-stylesheet.mjs).
const plan = deferredPlan({ landingConfigPath: here('./tailwind.config.ts'), lazyConfigPath: here('./tailwind.calendar.config.ts') });

export default {
  plugins: [
    plannedTailwind(plan),
    autoprefixer(),
    dropLandingRules({ landing: here('./src/index.css'), plan, lazy: ['/src/components/calendar/calendar.css'] }),
  ],
};

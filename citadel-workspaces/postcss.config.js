import { fileURLToPath } from 'node:url';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { dropLandingRules, lazySheetPlan } from './scripts/lib/lazy-stylesheet.mjs';

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

// The Calendar's classes load with it, not on every page (scripts/lib/lazy-stylesheet.mjs).
const plan = await lazySheetPlan({ landingConfigPath: here('./tailwind.config.ts'), lazyConfigPath: here('./tailwind.calendar.config.ts') });

export default {
  plugins: [
    tailwindcss(plan.landingConfig),
    autoprefixer(),
    dropLandingRules({ landing: here('./src/index.css'), landingConfig: plan.landingConfig, lazy: ['/src/components/calendar/calendar.css'] }),
  ],
};

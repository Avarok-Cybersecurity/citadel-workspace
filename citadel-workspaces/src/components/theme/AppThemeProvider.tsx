/**
 * The colour-mode provider every page of the product mounts: the app (App.tsx) and the consent
 * pop-up (oauth-popup/main.tsx), so a component reading useTheme() -- Sonner, the Turnstile widget
 * -- resolves the same mode in both.
 *
 * defaultTheme keeps the product dark unless the device chose otherwise; `attribute="class"`
 * matches tailwind.config's darkMode: ["class"]; disableTransitionOnChange stops every transition
 * on the page firing at once when the class flips. The key is the one the first paint reads
 * (look-snapshot.ts COLOR_MODE_KEY).
 */
import type { ReactNode } from 'react';
import { ThemeProvider } from 'next-themes';
import { DEFAULT_COLOR_MODE } from '@/lib/first-paint-defaults';
import { COLOR_MODE_KEY } from '@/lib/theme/material/look-snapshot';

export function AppThemeProvider({ children }: { readonly children: ReactNode }): JSX.Element {
  return (
    <ThemeProvider attribute="class" defaultTheme={DEFAULT_COLOR_MODE} enableSystem disableTransitionOnChange storageKey={COLOR_MODE_KEY}>
      {children}
    </ThemeProvider>
  );
}

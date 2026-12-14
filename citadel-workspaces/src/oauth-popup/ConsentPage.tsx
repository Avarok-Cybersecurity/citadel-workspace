/**
 * The pop-up's page: the product's colour-mode provider around the frame, so what reads useTheme()
 * inside it (the human check's Turnstile widget) draws in the mode the page shows.
 */
import type { ReactNode } from 'react';
import { AppThemeProvider } from '@/components/theme/AppThemeProvider';
import { ConsentFrame } from './ConsentFrame';

export function ConsentPage({ host, children }: { readonly host: string; readonly children: ReactNode }): JSX.Element {
  return <AppThemeProvider><ConsentFrame host={host}>{children}</ConsentFrame></AppThemeProvider>;
}

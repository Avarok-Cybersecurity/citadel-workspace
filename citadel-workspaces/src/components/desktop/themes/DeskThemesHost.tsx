/** The desktop themes for whoever is signed in on this tab, over the device's desktop store. Loaded only when the store's "Desktop themes" is opened. */
import { lazy, Suspense, useMemo, type LazyExoticComponent } from 'react';
import { useTabIdentity } from '@/hooks/use-tab-identity';
import { deviceDeskStore } from '@/lib/desktop/desk-device';
import type { StylePort } from '@/lib/desktop/desk-store';

const DeskThemes: LazyExoticComponent<(typeof import('./DeskThemes'))['default']> = lazy(() => import('./DeskThemes'));

export function DeskThemesHost(): JSX.Element {
  const cid: bigint | undefined = useTabIdentity()?.cid;
  const port: StylePort | null = useMemo((): StylePort | null => (cid === undefined || cid <= 0n ? null : deviceDeskStore.styleOf(cid)), [cid]);
  return <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading the themes…</p>}><DeskThemes port={port} /></Suspense>;
}

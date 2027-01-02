/**
 * An app in a window: by itself, or on a file of the person's own storage. One that was opened by
 * itself and then saved what it had goes on running: the window is on that file from then on, and
 * only the next start opens it from there.
 */
import { useEffect } from 'react';
import { AppTabPane } from '@/components/office/app-zone/AppTabPane';
import type { SavedFile } from '@/lib/desktop/app-window/app-window';
import { useAppWindow, useWindowFace } from './app-window-context';
import type { PaneFile } from './desk-ports';
import { FileAppPane } from './FileAppPane';

export function WindowAppPane({ appId, tabId, on }: { appId: string; tabId: string; on: PaneFile | null }): JSX.Element | null {
  const made: SavedFile | null = useWindowFace(useAppWindow())?.made ?? null;
  const onMoved: PaneFile['onMoved'] | undefined = on?.onMoved;
  useEffect((): (() => void) | undefined => (onMoved === undefined ? undefined : made?.onMoved(onMoved)), [made, onMoved]);
  return on === null || made !== null ? <AppTabPane appId={appId} tabId={tabId} placed="window" file={null} card={false} /> : <FileAppPane appId={appId} tabId={tabId} on={on} />;
}

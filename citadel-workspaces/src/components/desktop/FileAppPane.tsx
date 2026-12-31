/**
 * An app open on a file of the person's own storage, in a window or a card. It stays on that file
 * whatever it is called next and wherever it goes (lib/revfs/server-file-source.ts), and says so when
 * it is not there any more.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppTabPane } from '@/components/office/app-zone/AppTabPane';
import { Button } from '@/components/ui/button';
import { revfsService } from '@/lib/revfs';
import { ServerFiles, type ServerFile } from '@/lib/revfs/server-file-source';
import type { PaneFile } from './desk-ports';

const FILES: ServerFiles = new ServerFiles(revfsService);
type Found = { readonly kind: 'looking' } | { readonly kind: 'file'; readonly file: ServerFile } | { readonly kind: 'none'; readonly why: string };
const LOOKING: Found = { kind: 'looking' };

export function FileAppPane({ appId, tabId, on }: { appId: string; tabId: string; on: PaneFile }): JSX.Element | null {
  const [found, setFound] = useState<Found>(LOOKING);
  const { account, path, card, onMoved } = on;
  const file: ServerFile | null = found.kind === 'file' ? found.file : null;
  const look: () => () => void = useCallback((): (() => void) => {
    let live: boolean = true;
    FILES.at(account, path).then(
      (now: ServerFile): void => { if (live) setFound({ kind: 'file', file: now }); },
      (error: unknown): void => { if (live) setFound({ kind: 'none', why: error instanceof Error ? error.message : String(error) }); },
    );
    return (): void => { live = false; };
  }, [account, path]);
  // The file went to a new path and this window with it: it is the one already open.
  const stands: boolean = file?.path() === path;
  useEffect((): (() => void) | undefined => (stands ? undefined : look()), [stands, look]);
  useEffect((): (() => void) | undefined => file?.onMoved(onMoved), [file, onMoved]);

  if (found.kind === 'looking') return null;
  if (found.kind === 'none') {
    return (
      <div role="alert" className="flex h-full flex-col items-start gap-[8px] overflow-auto p-[12px] text-[13px]" data-testid="desk-file-gone">
        <p className="m-0">“{path.slice(path.lastIndexOf('/') + 1)}” was not opened. {found.why}</p>
        <Button size="sm" variant="outline" onClick={(): void => { setFound(LOOKING); look(); }}>Try again</Button>
      </div>
    );
  }
  return <AppTabPane key={found.file.keptAs} appId={appId} tabId={tabId} placed="window" file={found.file} card={card} />;
}

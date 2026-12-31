/** The person's own picture behind this desktop: read when it is wanted, and an address the page can draw it from for as long as it is. */
import { useCallback, useEffect, useState } from 'react';
import { errorLog } from '@/lib/debug-config';
import type { DeskPictures } from '@/lib/desktop/desk-picture';

export interface DeskPicture {
  readonly url: string | null;
  /** Keeps `file` as this desktop's picture; a reason when it cannot be one. */
  readonly keep: (file: Blob) => Promise<string | null>;
}
interface PictureAsk { readonly pictures: DeskPictures; readonly account: bigint | null; readonly nodeId: string; /** Whether it is behind the desktop, or offered. */ readonly wanted: boolean }

export function useDeskPicture({ pictures, account, nodeId, wanted }: PictureAsk): DeskPicture {
  const [blob, setBlob] = useState<Blob | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  useEffect((): (() => void) | undefined => {
    setBlob(null);
    if (!wanted || account === null) return undefined;
    let live: boolean = true;
    pictures.load(account, nodeId).then((kept: Blob | null): void => { if (live) setBlob(kept); })
      .catch((error: unknown): void => errorLog('Desktop', 'the picture behind this desktop could not be read on this device', error));
    return (): void => { live = false; };
  }, [pictures, account, nodeId, wanted]);
  useEffect((): (() => void) | undefined => {
    if (blob === null) { setUrl(null); return undefined; }
    const made: string = URL.createObjectURL(blob);
    setUrl(made);
    return (): void => URL.revokeObjectURL(made);
  }, [blob]);
  const keep: DeskPicture['keep'] = useCallback(async (file: Blob): Promise<string | null> => {
    if (account === null) return 'Sign in to keep a picture.';
    const read: Blob | string = await pictures.read(file);
    if (typeof read === 'string') return read;
    await pictures.save(account, nodeId, read);
    setBlob(read);
    return null;
  }, [pictures, account, nodeId]);
  return { url, keep };
}

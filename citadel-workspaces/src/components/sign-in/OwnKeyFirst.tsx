/**
 * "Sign in again" for an account this device has a key of its own for: signs in with it, and
 * shows the form (`children`) only when there is no such key or it did not work, saying why.
 */
import { useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useDialogOverlay } from '@/hooks/use-dialog-overlay';
import { connectionManager } from '@/lib/connection';
import { deviceKeyAccount } from '@/lib/device-pairing/device-key-sign-in';
import { DEVICE_KEY_COPY, PAIRING_COPY } from '@/lib/device-pairing/pairing-copy';
import { dialledHost } from '@/lib/sessions/same-server';
import type { StoredSession } from '@/types/session-types';
import { ownKeyNotice, signInWithOwnKey } from './sign-in-with-own-key';

function SigningIn({ stored, onCancel }: { stored: StoredSession; onCancel: () => void }): JSX.Element {
  const text: string = DEVICE_KEY_COPY.signingIn(stored.username, dialledHost(stored.serverAddress));
  const { ref, dialogProps } = useDialogOverlay({ label: text, onDismiss: onCancel });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" ref={ref} {...dialogProps} data-testid="own-key-sign-in">
      <div className="w-full max-w-sm space-y-4 rounded-lg border bg-background p-6 shadow-lg">
        <p role="status" className="flex items-center gap-2 text-sm">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          <span className="min-w-0 break-words">{text}</span>
        </p>
        <Button type="button" variant="outline" className="min-h-[44px] w-full" onClick={onCancel}>{PAIRING_COPY.cancel}</Button>
      </div>
    </div>
  );
}

/** Mount one per account (`key`): whether the device has a key is read once, as it opens. */
export function OwnKeyFirst({ username, server, onSignedIn, onCancel, children }: {
  username: string; server: string; onSignedIn: (cid: string) => void; onCancel: () => void;
  children: (notice: string | null) => JSX.Element;
}): JSX.Element {
  const [stored] = useState<StoredSession | null>(() => deviceKeyAccount(connectionManager.getStoredSessionsArray(), username, server));
  const [notice, setNotice] = useState<string | null>(null);
  const done: React.MutableRefObject<(cid: string) => void> = useRef(onSignedIn);
  done.current = onSignedIn;
  const asked: React.MutableRefObject<boolean> = useRef<boolean>(false);
  const open: React.MutableRefObject<boolean> = useRef<boolean>(true);

  useEffect(() => {
    open.current = true;
    if (stored !== null && !asked.current) {
      asked.current = true;
      signInWithOwnKey(stored)
        .then((cid: bigint): void => { if (open.current) done.current(cid.toString()); })
        .catch((error: unknown): void => { if (open.current) setNotice(ownKeyNotice(error)); });
    }
    return (): void => { open.current = false; };
  }, [stored]);

  if (stored !== null && notice === null) return <SigningIn stored={stored} onCancel={onCancel} />;
  return children(notice);
}

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { startCameraScan, type CameraScan } from '@/lib/device-pairing/camera/camera-scan';
import type { QrDecoder } from '@/lib/device-pairing/camera/qr-decoder';
import { PAIRING_COPY } from '@/lib/device-pairing/pairing-copy';
import type { PairingPorts } from './pairing-ports';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';

type Camera = { state: 'starting' } | { state: 'live'; decoder: QrDecoder['kind'] } | { state: 'unavailable' };

/**
 * The camera, reading for a device code, with pasting the code as the way in when there is no
 * camera, no permission, or no light. `onCode` answers whether the code was taken.
 */
export function QrScanner({ ports, onCode }: { ports: PairingPorts; onCode: (text: string) => Promise<boolean> }): JSX.Element {
  const video: React.RefObject<HTMLVideoElement> = useRef<HTMLVideoElement>(null);
  const [camera, setCamera] = useState<Camera>({ state: 'starting' });
  const [pasting, setPasting] = useState<boolean>(false);
  const [pasted, setPasted] = useState<string>('');
  const [pasteError, setPasteError] = useState<string | null>(null);
  /** The camera read a QR code that is not a device code (a menu, a link): say so, keep looking. */
  const [otherCode, setOtherCode] = useState<boolean>(false);
  const take: React.MutableRefObject<(text: string) => Promise<boolean>> = useRef(onCode);
  take.current = onCode;

  useEffect(() => {
    let scan: CameraScan | null = null;
    let live: boolean = true;
    const getUserMedia: PairingPorts['getUserMedia'] = ports.getUserMedia;
    const v: HTMLVideoElement | null = video.current;
    if (getUserMedia === null || v === null) { setCamera({ state: 'unavailable' }); setPasting(true); return; }
    (async (): Promise<void> => {
      const decoder: QrDecoder = await ports.decoder();
      const started: CameraScan = await startCameraScan(v, decoder, (text: string) => { void take.current(text).then((taken: boolean) => setOtherCode(!taken)); }, ports.scanIntervalMs, getUserMedia);
      if (!live) { started.stop(); return; }
      scan = started;
      setCamera({ state: 'live', decoder: decoder.kind });
    })().catch(() => { if (live) { setCamera({ state: 'unavailable' }); setPasting(true); } });
    return (): void => { live = false; scan?.stop(); };
  }, [ports]);

  const submit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    setPasteError(null);
    if (!(await take.current(pasted))) setPasteError(PAIRING_COPY.pasteNotACode);
  };

  return (
    <div className="space-y-3">
      <div className="relative overflow-hidden rounded-lg bg-muted aspect-square max-w-[280px] w-full mx-auto">
        <video ref={video} aria-label={PAIRING_COPY.cameraLabel} data-testid="pairing-camera"
          data-decoder={camera.state === 'live' ? camera.decoder : camera.state}
          className="h-full w-full object-cover" muted playsInline />
        {camera.state !== 'live' && (
          <p className="absolute inset-0 flex items-center justify-center p-4 text-center text-sm text-foreground" role="status">
            {camera.state === 'starting' ? PAIRING_COPY.cameraStarting : PAIRING_COPY.cameraUnavailable}
          </p>
        )}
      </div>
      {otherCode && camera.state === 'live' && <p role="status" className="text-sm text-muted-foreground">{PAIRING_COPY.pasteNotACode}</p>}
      {!pasting ? (
        <Button type="button" variant="link" className="min-h-[44px] w-full" onClick={() => setPasting(true)} data-testid="pairing-paste-toggle">
          {PAIRING_COPY.pasteToggle}
        </Button>
      ) : (
        <form className="space-y-2" onSubmit={(e) => { void submit(e); }}>
          <Label htmlFor="pairing-paste" className="text-sm font-medium">{PAIRING_COPY.pasteLabel}</Label>
          <Textarea {...WRITING_ASSISTANT_OPT_OUT} id="pairing-paste" value={pasted} rows={3} spellCheck={false} autoComplete="off"
            aria-invalid={pasteError !== null} aria-describedby={pasteError ? 'pairing-paste-error' : undefined}
            onChange={(e) => setPasted(e.target.value)} data-testid="pairing-paste" />
          {pasteError && <p id="pairing-paste-error" className="text-sm text-destructive">{pasteError}</p>}
          <Button type="submit" className="min-h-[44px] w-full" disabled={!pasted.trim()} data-testid="pairing-paste-submit">{PAIRING_COPY.pasteSubmit}</Button>
        </form>
      )}
    </div>
  );
}

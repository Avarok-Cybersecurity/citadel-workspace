import { useEffect, useRef, useState } from 'react';
import { qrModules } from '@/lib/device-pairing/qr-image';
import { RecoveryNotice } from '@/components/recovery-route/RecoveryNotice';
import { recovery } from '@/lib/recovery-route/recovery';

const MODULE_PX: number = 6;

/** A QR code for `text`, drawn dark on white in either theme so any camera reads it. */
export function QrCodeCanvas({ text, label }: { text: string; label: string }): JSX.Element {
  const canvas: React.RefObject<HTMLCanvasElement> = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState<number>(0);
  useEffect(() => {
    let live: boolean = true;
    qrModules(text).then((modules: boolean[][]) => {
      const c: HTMLCanvasElement | null = canvas.current;
      const g: CanvasRenderingContext2D | null | undefined = c?.getContext('2d');
      if (!live || !c || !g) return;
      c.width = c.height = modules.length * MODULE_PX;
      g.fillStyle = '#ffffff';
      g.fillRect(0, 0, c.width, c.height);
      g.fillStyle = '#000000';
      modules.forEach((row: boolean[], y: number) => row.forEach((dark: boolean, x: number) => {
        if (dark) g.fillRect(x * MODULE_PX, y * MODULE_PX, MODULE_PX, MODULE_PX);
      }));
    }).catch((e: unknown) => { if (live) setFailed(e instanceof Error ? e.message : String(e)); });
    return (): void => { live = false; };
  }, [text, attempt]);
  if (failed !== null) {
    return <RecoveryNotice recovery={recovery('devices.code.failed', { retry: async (): Promise<void> => { setFailed(null); setAttempt((n: number) => n + 1); } })} message={failed} />;
  }
  return (
    <canvas ref={canvas} role="img" aria-label={label} data-testid="pairing-qr"
      className="block w-full max-w-[264px] aspect-square mx-auto rounded-md [image-rendering:pixelated]" />
  );
}

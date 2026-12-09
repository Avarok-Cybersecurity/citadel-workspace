/**
 * The camera, read for a QR code a few times a second until one is found or the scan stops.
 * `getUserMedia` is passed in: the page's own, or a harness's stream.
 */
import type { QrDecoder } from './qr-decoder';

export type GetUserMedia = (constraints: MediaStreamConstraints) => Promise<MediaStream>;

export interface CameraScan { stop: () => void }

export async function startCameraScan(
  video: HTMLVideoElement, decoder: QrDecoder, onText: (text: string) => void, intervalMs: number, getUserMedia: GetUserMedia,
): Promise<CameraScan> {
  const stream: MediaStream = await getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  let stopped: boolean = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const stop = (): void => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };
  video.srcObject = stream;
  video.muted = true;
  video.playsInline = true;
  await video.play();
  const canvas: HTMLCanvasElement = document.createElement('canvas');
  const context: CanvasRenderingContext2D | null = canvas.getContext('2d', { willReadFrequently: true });
  if (context === null) { stop(); throw new Error('this browser cannot read camera frames'); }
  const look = async (): Promise<void> => {
    if (stopped) return;
    if (video.videoWidth > 0 && video.videoHeight > 0) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      context.drawImage(video, 0, 0);
      const texts: string[] = await decoder.decode(context.getImageData(0, 0, canvas.width, canvas.height)).catch((): string[] => []);
      if (stopped) return;
      for (const text of texts) onText(text);
    }
    if (!stopped) timer = setTimeout((): void => { void look(); }, intervalMs);
  };
  void look();
  return { stop };
}

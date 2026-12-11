/** What a person would see and hear of a call: flashes on a <video>, beeps in the audio stream. */
export interface Received {
  frames: number;
  audioPeak: number;
  readonly flashes: number[];
  readonly beeps: number[];
}

const LOUD: number = 0.05;
const QUIET: number = 0.02;

/** Watches the streams as the app's elements would get them; each may not exist yet. */
export function receive(context: AudioContext, video: () => MediaStream | undefined, audio: () => MediaStream | undefined): Received {
  const got: Received = { frames: 0, audioPeak: 0, flashes: [], beeps: [] };
  const element: HTMLVideoElement = document.createElement('video');
  element.muted = true;
  element.playsInline = true;
  document.body.append(element);
  const probe: CanvasRenderingContext2D | null = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  if (probe === null) throw new Error('no 2d canvas');
  let white: boolean = false;
  const onFrame = (): void => {
    got.frames += 1;
    probe.drawImage(element, 0, 0, 4, 4);
    const bright: boolean = probe.getImageData(1, 1, 1, 1).data[0] > 128;
    if (bright && !white) got.flashes.push(performance.now());
    white = bright;
    element.requestVideoFrameCallback(onFrame);
  };
  element.requestVideoFrameCallback(onFrame);

  let analyser: AnalyserNode | null = null;
  const samples: Float32Array<ArrayBuffer> = new Float32Array(256);
  let loud: boolean = false;
  setInterval((): void => {
    const picture: MediaStream | undefined = video();
    if (picture !== undefined && element.srcObject !== picture) {
      element.srcObject = picture;
      void element.play();
    }
    const sound: MediaStream | undefined = audio();
    if (sound !== undefined && analyser === null) {
      analyser = new AnalyserNode(context, { fftSize: samples.length });
      context.createMediaStreamSource(sound).connect(analyser);
    }
    if (analyser === null) return;
    analyser.getFloatTimeDomainData(samples);
    const level: number = Math.sqrt(samples.reduce((sum, x) => sum + x * x, 0) / samples.length);
    got.audioPeak = Math.max(got.audioPeak, level);
    if (level > LOUD && !loud) got.beeps.push(performance.now());
    loud = level > QUIET;
  }, 4);
  return got;
}

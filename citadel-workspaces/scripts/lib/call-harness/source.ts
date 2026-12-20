/** A camera and microphone of known content: a flash and a beep that begin together every second. */
const PERIOD_MS: number = 1000;
const ON_MS: number = 150;

export interface KnownSource {
  readonly stream: MediaStream;
  /** When each flash was drawn and each beep was due, on the page's clock. */
  readonly flashes: number[];
  readonly beeps: number[];
}

/** The microphone's shape: what a real device delivers is rarely what getUserMedia asked for. */
export interface MicShape {
  channels: number;
  sampleRate: number;
}

export function knownSource(seconds: number, mic: MicShape): KnownSource {
  // Its own graph, at the device's rate: the track it makes reports that rate and channel count.
  const context: AudioContext = new AudioContext({ sampleRate: mic.sampleRate });
  void context.resume();
  const startsAt: number = performance.now() + 500;
  const flashes: number[] = [];
  const beeps: number[] = Array.from({ length: seconds }, (_, i) => startsAt + i * PERIOD_MS);

  const canvas: HTMLCanvasElement = document.createElement('canvas');
  canvas.width = 1280;
  canvas.height = 720;
  const paint: CanvasRenderingContext2D | null = canvas.getContext('2d');
  if (paint === null) throw new Error('no 2d canvas');
  let wasOn: boolean = false;
  let step: number = 0;
  const draw = (): void => {
    const elapsed: number = performance.now() - startsAt;
    const on: boolean = elapsed >= 0 && elapsed % PERIOD_MS < ON_MS;
    if (on && !wasOn) flashes.push(performance.now());
    wasOn = on;
    paint.fillStyle = on ? '#fff' : '#101010';
    paint.fillRect(0, 0, canvas.width, canvas.height);
    // Something always moves, so the encoder never has an identical frame to skip.
    paint.fillStyle = '#48a';
    paint.fillRect((step++ * 16) % canvas.width, 500, 80, 80);
  };
  setInterval(draw, 1000 / 30);

  const tone: OscillatorNode = context.createOscillator();
  const gate: GainNode = context.createGain();
  gate.gain.value = 0;
  const microphone: MediaStreamAudioDestinationNode = new MediaStreamAudioDestinationNode(context, {
    channelCount: mic.channels,
    channelCountMode: 'explicit',
    channelInterpretation: 'discrete',
  });
  // The beep on every channel, so a receiver that keeps any one of them hears it.
  tone.connect(gate);
  const split: ChannelMergerNode = new ChannelMergerNode(context, { numberOfInputs: mic.channels });
  for (let channel: number = 0; channel < mic.channels; channel++) gate.connect(split, 0, channel);
  split.connect(microphone);
  tone.start();
  const base: number = context.currentTime + (startsAt - performance.now()) / 1000;
  for (let i: number = 0; i < seconds; i++) {
    gate.gain.setValueAtTime(0.5, base + i);
    gate.gain.setValueAtTime(0, base + i + ON_MS / 1000);
  }
  return { stream: new MediaStream([...canvas.captureStream(30).getTracks(), ...microphone.stream.getTracks()]), flashes, beeps };
}

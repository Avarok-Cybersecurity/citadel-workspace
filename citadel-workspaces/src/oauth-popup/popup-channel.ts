/**
 * The pop-up's side of the web_message handshake (contract §2.3): it posts a hello to its opener,
 * addressed to the link's origin, and takes an ack only from that origin AND that window, carrying
 * the link's state. A result goes out once, only after the ack, and only to the origin the kernel
 * says the app registered (which must be the one the handshake proved).
 *
 * The browser is behind `OpenerPort` (SBIO): browser-opener.ts is the real one, tests hand in theirs.
 */
import { helloFor, isAckFor, resultFor, type ConsentOutcome } from './popup-messages';

/** A message event, as much of it as the guard reads. */
export interface InboundMessage {
  readonly origin: string;
  readonly source: unknown;
  readonly data: unknown;
}

export interface OpenerPort {
  /** The window that opened this one, or null when there is none. */
  readonly opener: unknown;
  post(message: unknown, targetOrigin: string): void;
  /** Delivers every message this window receives until the returned function is called. */
  listen(handler: (message: InboundMessage) => void): () => void;
}

export type ChannelState = 'idle' | 'awaiting-ack' | 'proved' | 'answered';

export class PopupChannelError extends Error {
  constructor(detail: string) {
    super(detail);
    this.name = 'PopupChannelError';
  }
}

export class PopupChannel {
  private state: ChannelState = 'idle';
  private stop: (() => void) | null = null;

  constructor(
    private readonly port: OpenerPort,
    private readonly origin: string,
    private readonly linkState: string,
  ) {}

  get current(): ChannelState {
    return this.state;
  }

  /** Posts the hello; resolves when the ack arrives. A message failing the guard is ignored. */
  prove(): Promise<void> {
    if (this.state !== 'idle') throw new PopupChannelError('the handshake has already started');
    if (this.port.opener === null || this.port.opener === undefined) {
      throw new PopupChannelError('This window was not opened by the app, so it cannot answer it.');
    }
    const opener: unknown = this.port.opener;
    return new Promise<void>((resolve: () => void): void => {
      this.stop = this.port.listen((message: InboundMessage): void => {
        if (this.state !== 'awaiting-ack') return;
        if (message.origin !== this.origin || message.source !== opener) return;
        if (!isAckFor(message.data, this.linkState)) return;
        this.state = 'proved';
        this.close();
        resolve();
      });
      this.state = 'awaiting-ack';
      this.port.post(helloFor(this.linkState), this.origin);
    });
  }

  /** Posts the one result to `returnOrigin`, which must be the origin the handshake proved. */
  answer(returnOrigin: string, outcome: ConsentOutcome): void {
    if (this.state === 'answered') throw new PopupChannelError('the app has already been answered');
    if (this.state !== 'proved') throw new PopupChannelError('the app has not answered the handshake');
    if (returnOrigin !== this.origin) throw new PopupChannelError('the registered origin is not the one that opened this window');
    this.state = 'answered';
    this.port.post(resultFor(this.linkState, outcome), returnOrigin);
  }

  close(): void {
    this.stop?.();
    this.stop = null;
  }
}

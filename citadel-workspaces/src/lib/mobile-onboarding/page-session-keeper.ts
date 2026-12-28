/**
 * The page's own copy of the sessions it signed in on the installed agent (page-sessions.ts), held
 * from the first time this tab is on that agent. Its code is fetched then, off the landing path;
 * whoever asks meanwhile waits for the giving back that follows.
 */
import type { KeptSessionsBack } from './kept-sessions-back';
import type { PageSessions } from './page-sessions';
import type { TransportReadiness, TransportReadinessSource } from './transport-readiness';

export interface PageSessionKeeper {
  /** Null where this tab does not lead, or was never on the installed agent. */
  back(): Promise<KeptSessionsBack> | null;
  /** Null when nothing is on its way back. */
  returning(): Promise<KeptSessionsBack> | null;
}

export interface SessionKeeperDeps {
  readonly readiness: Pick<TransportReadinessSource, 'get' | 'subscribe'>;
  /** Only the leading tab is on the agent. */
  leads(): boolean;
  /** The page's sessions, watching the transport already and given back where it is on the agent now. */
  open(): Promise<PageSessions>;
}

export function sessionKeeper({ readiness, leads, open }: SessionKeeperDeps): PageSessionKeeper {
  let opened: PageSessions | null = null;
  let opening: Promise<KeptSessionsBack> | null = null;
  const start = (): void => {
    const now: TransportReadiness = readiness.get();
    if (opening !== null || now.kind !== 'ready' || now.mode !== 'loopback') return;
    stop();
    opening = open().then((sessions: PageSessions): Promise<KeptSessionsBack> => {
      const first: Promise<KeptSessionsBack> = sessions.back();
      opened = sessions;
      return first;
    }).catch((error: unknown): KeptSessionsBack => ({ kind: 'failed', error }));
  };
  const stop: () => void = readiness.subscribe(start);
  start();
  return {
    back: (): Promise<KeptSessionsBack> | null => (leads() ? opened?.back() ?? opening : null),
    returning: (): Promise<KeptSessionsBack> | null => (opened !== null ? opened.returning() : opening),
  };
}

let page: PageSessionKeeper | null = null;
export function keepsThisPagesSessions(keeper: PageSessionKeeper): void { page = keeper; }
export function thisPagesSessions(): PageSessionKeeper | null { return page; }

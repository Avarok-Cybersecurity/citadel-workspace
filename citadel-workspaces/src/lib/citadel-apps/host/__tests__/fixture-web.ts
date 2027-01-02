/** The reference host's `net.host` (harness/src/web.rs): the pages a run lists, each redirect handed back. */
import type { OpArgs, OpReplies } from '../../sdk/generated/AbiConstants';
import type { HostNetPort, PortAnswer } from '../ports';

export interface FixtureWeb {
  readonly rate: number;
  /** Where each URL redirects to; null answers 200. */
  readonly pages: Readonly<Record<string, string | null>>;
}

export function fixtureWeb(web: FixtureWeb): HostNetPort {
  let left: number = web.rate;
  const none: () => PortAnswer<never> = () => ({ refused: { unavailable: 'no port in the reference host' } });
  return {
    HostFetch: none, HostFetchOpen: none, HostFetchHopOpen: none, NetStreamRead: none, NetStreamClose: none,
    HostFetchHop: async ({ request }: OpArgs['HostFetchHop']): Promise<PortAnswer<OpReplies['HostFetchHop']>> => {
      const to: string | null | undefined = web.pages[request.url];
      if (to === undefined) return { refused: { policy: 'denied' } };
      if (left === 0) return { refused: { limit: 'rate' } };
      left--;
      return { ok: { status: to === null ? 200 : 302, headers: to === null ? [] : [['location', to]], body: new Uint8Array(0) } };
    },
  };
}

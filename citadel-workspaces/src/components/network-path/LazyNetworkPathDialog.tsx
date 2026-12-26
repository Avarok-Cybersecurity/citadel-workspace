/**
 * The network path dialog as the chips open it: fetched (with React Flow) on the first press and
 * never with the app, and given the agent (its feed and pin requests) from the one wiring module.
 */
import { lazyDialog } from '@/components/lazy-dialog';
import type { NetworkPathDialogProps } from './NetworkPathDialog';

export type NetworkPathLaunch = Omit<NetworkPathDialogProps, 'agent'>;

export const LazyNetworkPathDialog: (props: NetworkPathLaunch) => JSX.Element | null = lazyDialog<NetworkPathLaunch>(
  async () => {
    const [{ NetworkPathDialog }, { networkPathAgent }] = await Promise.all([import('./NetworkPathDialog'), import('@/lib/network-path/wiring')]);
    return (props: NetworkPathLaunch): JSX.Element => <NetworkPathDialog {...props} agent={networkPathAgent} />;
  },
  (props: NetworkPathLaunch): boolean => props.open,
);

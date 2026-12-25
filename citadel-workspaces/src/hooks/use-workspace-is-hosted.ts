/** Whether this tab's workspace is one Citadel hosts, from the address it is on; null while that is not known. */
import { useWorkspaceAddress } from '@/hooks/use-workspace-address';
import { connectionManager } from '@/lib/connection';
import { hostedWorkspaceSlug } from '@/lib/onboarding/billing-portal';

export function useWorkspaceIsHosted(): boolean | null {
  const address: string | undefined = useWorkspaceAddress(true, connectionManager.getConnectionInfo()?.serverAddress);
  return address === undefined ? null : hostedWorkspaceSlug(address) !== undefined;
}

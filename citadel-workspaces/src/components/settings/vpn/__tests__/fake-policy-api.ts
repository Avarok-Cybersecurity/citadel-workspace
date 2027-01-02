/** The workspace server's answers to GetPolicy, as the policy port gives them to the section. */
import { VpnPolicyRefusedError, VpnUnknownToServerError, type VpnPolicyAnswer, type VpnPolicyApi } from '@/lib/vpn/advertise-port';

export const answering = (read: () => Promise<VpnPolicyAnswer>): VpnPolicyApi => ({ read, save: async (): Promise<VpnPolicyAnswer> => { throw new Error('not reached'); }, keepRecords: async (): Promise<VpnPolicyAnswer> => { throw new Error('not reached'); } });
export const failing = (error: () => Error): VpnPolicyApi => answering(async (): Promise<VpnPolicyAnswer> => { throw error(); });

/** A server that knows VPN refuses a member the admins' policy. */
export const KNOWN: VpnPolicyApi = failing((): Error => new VpnPolicyRefusedError('Permission', 'Only admins can change this.'));
export const OLDER: VpnPolicyApi = failing((): Error => new VpnUnknownToServerError('unknown variant `WorkspaceVpn`'));

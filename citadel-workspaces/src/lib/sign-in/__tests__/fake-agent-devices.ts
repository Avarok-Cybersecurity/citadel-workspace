/**
 * The fake agent's answers about an account's devices (split from fake-agent.ts for length), as
 * requests/account_devices.rs gives them: a first device that never approved another has no device
 * id, and a recovery session may ask neither.
 */
import { RECOVERY_ONLY } from './fake-agent-recovery';

/** What this device is to the account, and the devices it approved. */
export interface FakeDevices {
  role: 'Primary' | 'Certified';
  /** Null on a first device that never approved another. */
  deviceId: string | null;
  approved: Array<{ id: string; revoked: boolean }>;
}

export const ONLY_DEVICE: FakeDevices = { role: 'Primary', deviceId: null, approved: [] };

export function answerAboutDevices(
  emit: (variant: string, body: Record<string, unknown>) => void, variant: string, body: Record<string, unknown>, devices: FakeDevices, recovering: boolean,
): void {
  const of: { cid: unknown; request_id: unknown } = { cid: body.cid, request_id: body.request_id };
  if (recovering) { emit('AccountDevicesFailure', { ...of, message: RECOVERY_ONLY }); return; }
  if (variant === 'GetDeviceStanding') {
    emit('DeviceStanding', {
      ...of, role: devices.role, ...(devices.deviceId === null ? {} : { device_id_hex: devices.deviceId }), identity_fingerprint: 'abcd-efgh',
      is_last_device: devices.role === 'Primary' && devices.approved.every((d) => d.revoked), revocation_epoch: 0n,
    });
    return;
  }
  emit('AccountDevices', {
    ...of, role: devices.role,
    devices: devices.approved.map((d) => ({ device_id_hex: d.id, label: 'Phone', fingerprint: 'ijkl-mnop', certified_at_s: 1n, revoked: d.revoked })),
  });
}

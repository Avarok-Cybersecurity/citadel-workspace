/**
 * An account's devices, as the agent reports them (citadel-internal-service-types/src/
 * account_devices.rs): what this device is to the account, the devices its identity approved,
 * and revoking one. Only the device holding the identity (the primary) can revoke.
 */
import { askAgent, type Ask, type Fields } from './agent-ask';

const FAILURE: string = 'AccountDevicesFailure';

export type DeviceRole = 'Primary' | 'Certified' | 'Revoked';

export interface DeviceStanding {
  role: DeviceRole;
  deviceIdHex: string | null;
  identityFingerprint: string;
  /** Losing this device loses the identity: no other live device holds or can regain it. */
  isLastDevice: boolean;
}

export interface AccountDevice {
  deviceIdHex: string;
  label: string;
  fingerprint: string;
  certifiedAtS: bigint;
  revoked: boolean;
}

export interface Revoked { revocationEpoch: bigint; published: boolean; notPublished: string | null }

export interface AccountDevices {
  standing: () => Promise<DeviceStanding>;
  list: () => Promise<{ role: DeviceRole; devices: AccountDevice[] }>;
  revoke: (deviceIdHex: string) => Promise<Revoked>;
}

function roleOf(value: unknown): DeviceRole {
  if (value === 'Primary' || value === 'Certified' || value === 'Revoked') return value;
  throw new Error(`the agent named an unknown device role: ${String(value)}`);
}

const optionalText = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 ? value : null);
const big = (value: unknown): bigint => (typeof value === 'bigint' ? value : BigInt(Number(value ?? 0)));

function deviceOf(d: Fields): AccountDevice {
  return { deviceIdHex: String(d.device_id_hex), label: String(d.label), fingerprint: String(d.fingerprint), certifiedAtS: big(d.certified_at_s), revoked: d.revoked === true };
}

export function accountDevices(ask: Ask, cid: bigint): AccountDevices {
  return {
    standing: async (): Promise<DeviceStanding> => {
      const a: Fields = await askAgent(ask, 'GetDeviceStanding', { cid }, 'DeviceStanding', FAILURE);
      return { role: roleOf(a.role), deviceIdHex: optionalText(a.device_id_hex), identityFingerprint: String(a.identity_fingerprint ?? ''), isLastDevice: a.is_last_device === true };
    },
    list: async (): Promise<{ role: DeviceRole; devices: AccountDevice[] }> => {
      const a: Fields = await askAgent(ask, 'ListAccountDevices', { cid }, 'AccountDevices', FAILURE);
      const devices: unknown[] = Array.isArray(a.devices) ? a.devices : [];
      return { role: roleOf(a.role), devices: devices.filter((d: unknown): d is Fields => typeof d === 'object' && d !== null).map(deviceOf) };
    },
    revoke: async (deviceIdHex: string): Promise<Revoked> => {
      const a: Fields = await askAgent(ask, 'RevokeAccountDevice', { cid, device_id_hex: deviceIdHex }, 'AccountDeviceRevoked', FAILURE);
      return { revocationEpoch: big(a.revocation_epoch), published: a.published === true, notPublished: optionalText(a.not_published) };
    },
  };
}

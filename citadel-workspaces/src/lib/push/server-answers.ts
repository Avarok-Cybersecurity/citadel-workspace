/**
 * The workspace protocol's push requests (the generated types) and their answers, narrowed from
 * `unknown` (pure).
 */
import type { WorkspaceProtocolRequest } from 'citadel-workspace-client-ts';

export type PushRequest = Extract<WorkspaceProtocolRequest, 'GetPushKey' | { RegisterPushTarget: unknown } | { UnregisterPushTarget: unknown }>;

/** `RegisterPushTarget`'s fields. */
export type RegisterPushTarget = Extract<WorkspaceProtocolRequest, { RegisterPushTarget: unknown }>['RegisterPushTarget'];

/** What a server pushes with: its VAPID key, and the wake key it signs notices with (null: an older server, whose pushes carry no signed notice). */
export interface ServerPushKey {
  applicationServerKey: string;
  wakeVerifyingKey: string | null;
}

export type PushAnswer =
  | ({ kind: 'key' } & ServerPushKey)
  | { kind: 'registered'; deviceId: string }
  | { kind: 'unregistered'; deviceId: string }
  | { kind: 'unavailable'; reason: string };

const BASE64URL: RegExp = /^[A-Za-z0-9_-]+$/;

function variant(value: unknown, name: string): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object') return null;
  const inner: unknown = (value as Record<string, unknown>)[name];
  return inner !== null && typeof inner === 'object' ? (inner as Record<string, unknown>) : null;
}

const text = (record: Record<string, unknown> | null, field: string): string | null =>
  record !== null && typeof record[field] === 'string' ? (record[field] as string) : null;

/** A push answer, or null when `response` is some other workspace response. */
export function readPushAnswer(response: unknown): PushAnswer | null {
  const pushKey: Record<string, unknown> | null = variant(response, 'PushKey');
  const key: string | null = text(pushKey, 'application_server_key');
  if (key !== null) {
    const wake: string | null = text(pushKey, 'wake_verifying_key');
    if (!BASE64URL.test(key) || (wake !== null && !BASE64URL.test(wake))) return null;
    return { kind: 'key', applicationServerKey: key, wakeVerifyingKey: wake };
  }
  const registered: string | null = text(variant(response, 'PushTargetRegistered'), 'device_id');
  if (registered !== null) return { kind: 'registered', deviceId: registered };
  const unregistered: string | null = text(variant(response, 'PushTargetUnregistered'), 'device_id');
  if (unregistered !== null) return { kind: 'unregistered', deviceId: unregistered };
  const reason: string | null = text(variant(response, 'PushUnavailable'), 'reason');
  if (reason !== null) return { kind: 'unavailable', reason };
  return null;
}

/** Whether `answer` answers `request` (the protocol carries no request id; see push-server-port.ts). */
export function answers(request: PushRequest, answer: PushAnswer): boolean {
  if (answer.kind === 'unavailable') return true;
  if (request === 'GetPushKey') return answer.kind === 'key';
  if ('RegisterPushTarget' in request) return answer.kind === 'registered' && answer.deviceId === request.RegisterPushTarget.device_id;
  return answer.kind === 'unregistered' && answer.deviceId === request.UnregisterPushTarget.device_id;
}

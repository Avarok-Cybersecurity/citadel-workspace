/**
 * Web Push configuration, from `env`. Vars (wrangler.toml) are required; the VAPID key is a
 * secret and optional: without it the object's notify path is NO_NOTIFY, said once at start.
 * The VAPID subject (the operator contact a push service may use) is the deployment's own
 * PUBLIC_ORIGIN, an https URL RFC 8292 §2.1 accepts.
 */
import { optional, required } from "../http.mjs";
import { pushPolicy } from "./notifier-policy.mjs";
import { parseVapidKey } from "./vapid.mjs";
import { TenantPush } from "./tenant-push.mjs";
import { NO_NOTIFY, WebPushNotify } from "./web-push-notify.mjs";
import { wakeSealPort } from "./wake-seal.mjs";

/** A var that must be a whole number within [min, max]. */
function wholeIn(env, name, min, max) {
  const value = Number(required(env, name));
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} is a whole number from ${min} to ${max}`);
  return value;
}

export function pushConfig(env) {
  const backoffSeconds = required(env, "WEB_PUSH_BACKOFF_SECONDS").split(",").map((s) => Number(s.trim()));
  const jitter = Number(required(env, "WEB_PUSH_JITTER"));
  const key = optional(env, "WEB_PUSH_VAPID_KEY");
  return {
    policy: pushPolicy({ backoffSeconds, minIntervalSeconds: wholeIn(env, "WEB_PUSH_MIN_INTERVAL_SECONDS", 0, 3600), jitter }),
    // RFC 8030 TTL: how long a push service may hold a push for an unreachable device.
    ttlSeconds: wholeIn(env, "WEB_PUSH_TTL_SECONDS", 0, 2419200),
    maxDevices: wholeIn(env, "WEB_PUSH_MAX_DEVICES_PER_ACCOUNT", 1, 100),
    subject: required(env, "PUBLIC_ORIGIN"),
    key: key === null ? null : parseVapidKey(key),
  };
}

/**
 * The object's notifier over `sql`, configured from `env`: Web Push when the VAPID key is set,
 * NO_NOTIFY (said once, here) when it is not.
 */
export function objectPush(sql, env) {
  const cfg = pushConfig(env);
  const subtle = crypto.subtle;
  const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));
  if (cfg.key === null) console.warn("[tenant] WEB_PUSH_VAPID_KEY is not set: no push notifications are sent");
  const notify = cfg.key === null
    ? NO_NOTIFY
    : new WebPushNotify({ jwk: cfg.key, subject: cfg.subject, ttlSeconds: cfg.ttlSeconds, io: { subtle, fetch: (url, init) => fetch(url, init), nowMs: Date.now, randomBytes } });
  // Math.random only spreads backoffs (jitter); nothing secret depends on it.
  return new TenantPush(sql, {
    notify, seal: wakeSealPort(randomBytes), policy: cfg.policy, maxDevices: cfg.maxDevices, io: { subtle, nowMs: Date.now, random: Math.random },
  });
}

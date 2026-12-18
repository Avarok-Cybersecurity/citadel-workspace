/**
 * The usage monitor, run by the Worker's Cron trigger (`scheduled()` in worker.mjs). For every
 * active tenant it:
 *   1. repairs entitlement drift: the object is given what the registry says it should enforce
 *      (a webhook whose object write and D1 batch parted ways, or an object provisioned before a
 *      limit existed);
 *   2. copies the object's recent periods' totals into D1 (`tenant_usage`), overwriting;
 *   3. reports relay beyond the tier's included GB to Stripe's Billing Meter, in whole GB, once:
 *      an outbox row is opened, the event sent under an identifier naming the GB it covers, and
 *      only then is the report recorded (the webhook's rule: record AFTER the write it guards);
 *   4. takes the census of the object's accounts by auth-record version (control/auth-versions.mjs):
 *      counts only, logged and kept in D1, warning while any legacy Argon2 account remains, and
 *      appends the day's account count once per UTC day (operator_daily, the operator dashboard);
 *   5. for a comp grant, records each spend-alarm threshold reached (control/coupon-alarm.mjs) once
 *      per period and metric, and logs it. Nothing is cut: an unmetered grant's relay is neither
 *      reported nor billed, and a trial's is recorded but not billed, as a free tenant's is;
 *   6. warns when our relay servers measured clearly more than the tenant's agents reported
 *      (control/turn/usage.mjs). What is billed stays what was reported.
 * The object is authoritative for its own limits; a missed run delays a report, nothing more.
 * The registry's entitlements include a grant's `unlimited`, so drift repair keeps a grant.
 */
import { AUTH_VERSION_KEYS } from "./auth-versions.mjs";
import { COUPONS, entitlements, METERING, OVERAGE_EVENT, overageBilledOn, overageSoldWith } from "./plans.mjs";
import { alarmsOf } from "./coupon-alarm.mjs";
import { measuredFor, underReported } from "./turn/usage.mjs";
import { periodAt, relayBytes } from "./meter.mjs";
import { stripe } from "./stripe.mjs";

/** Whole GB of metered usage beyond what the tier includes. */
/** Whole GB relayed past `includedGb`; none past no limit (`null`, an unlimited grant's). */
export function overageGb(bytes, includedGb) {
  if (includedGb === null) return 0;
  if (!Number.isInteger(includedGb) || includedGb < 0) throw new Error(`relay_gb_included is a count or null (${JSON.stringify(includedGb)})`);
  return Math.max(0, Math.floor(bytes / METERING.gb_bytes) - includedGb);
}

export async function runMonitor(io, cfg, turn) {
  const failures = [];
  for (const row of await io.store.active()) {
    try {
      await monitorTenant(io, cfg, turn, row);
    } catch (e) {
      failures.push(`${row.slug}: ${e?.message ?? e}`);
    }
  }
  // Every tenant is visited whatever one of them does; the run still fails, loudly, if any did.
  if (failures.length) throw new Error(`usage monitor: ${failures.length} tenant(s) failed: ${failures.join("; ")}`);
}

async function monitorTenant(io, cfg, turn, row) {
  const object = io.tenant(row.slug);
  const want = entitlements(row);
  const seen = await object.usage();
  if (!sameEntitlements(seen.entitlements, want)) {
    console.warn(`[monitor] ${row.slug}: the object's entitlements differ from the registry's; pushing them`);
    await object.setEntitlements(want);
  }
  const counts = await census(io, row, object);
  if (row.grant_id !== null) await alarms(io, row, want, seen, counts);
  if (want.relay_unmetered) return;
  for (const period of seen.periods) {
    const measured = await measuredFor(io, turn.servers, row.tenant_id, period);
    if (underReported(measured, period.turn_bytes)) console.warn(`[monitor] ${row.slug}: our relays carried ${measured} bytes and its agents reported ${period.turn_bytes}`);
    const overage = overageGb(relayBytes(period), want.relay_gb_included);
    const sent = await io.usage.record(row.tenant_id, period, want.relay_gb_included, overage, io.now());
    if (sent.pending === null && overage <= sent.reported) continue;
    const billed = cfg.deployment.billing && !want.trial_clamped;
    if (!billed || (!overageSoldWith(row.tier, row.interval) && !(row.usage_subscription && overageBilledOn(row.tier)))) {
      // A deployment that bills nothing, free, a trial, or a yearly plan whose usage-only
      // subscription does not exist yet.
      console.warn(`[monitor] ${row.slug}: ${overage} GB over the ${row.tier}/${row.interval} relay, which is not billed`);
      continue;
    }
    await report(io, cfg, row, period.period_start, overage);
  }
}

/** A comp grant's spend alarm: each threshold reached, recorded once per period and logged. */
async function alarms(io, row, want, seen, counts) {
  const grant = COUPONS.grants.get(row.grant_id);
  const members = AUTH_VERSION_KEYS.reduce((n, k) => n + counts[k], 0);
  const periodStart = periodAt(want, io.nowMs()).start;
  for (const alarm of alarmsOf(grant.alarm, { periods: seen.periods, storage_bytes: seen.storage_bytes, members }, periodStart)) {
    if (await io.coupons.alarm(row.tenant_id, row.coupon_hash, alarm, io.nowMs())) {
      console.warn(`[monitor] ALARM ${row.slug} ${alarm.metric} ${alarm.value}`);
    }
  }
}

/** The tenant's accounts by auth-record version: counts only, never a username or a CID. */
async function census(io, row, object) {
  const counts = await object.authVersions();
  await io.authVersions.record(row.tenant_id, counts, io.now());
  // The census keeps only the latest counts; growth needs a day-by-day history (operator dashboard).
  await io.operator.recordDaily(row.tenant_id, row.tier, AUTH_VERSION_KEYS.reduce((n, k) => n + counts[k], 0), io.nowMs());
  console.log(`[monitor] ${row.slug}: auth records ${AUTH_VERSION_KEYS.map((k) => `${k}=${counts[k]}`).join(" ")}`);
  if (counts.legacy_argon > 0) console.warn(`[monitor] ${row.slug}: ${counts.legacy_argon} legacy Argon2 account(s) remain`);
  if (counts.undecodable > 0) console.warn(`[monitor] ${row.slug}: ${counts.undecodable} account record(s) could not be read for the census`);
  return counts;
}

async function report(io, cfg, row, periodStart, overage) {
  if (!cfg.stripeKey) throw new Error("STRIPE_SECRET_KEY is not set: relay overage cannot be reported");
  if (!row.stripe_customer) throw new Error(`a ${row.tier} tenant with no Stripe customer is over its relay`);
  const { reported, pending } = await io.usage.openReport(row.tenant_id, periodStart, overage);
  if (pending === null) return; // another run closed it meanwhile
  const identifier = `relay-${row.tenant_id}-${periodStart}-${reported}-${pending}`;
  await stripe(
    io,
    cfg.stripeKey,
    "POST",
    "/billing/meter_events",
    {
      event_name: OVERAGE_EVENT,
      "payload[stripe_customer_id]": row.stripe_customer,
      "payload[value]": String(pending - reported),
      identifier,
    },
    identifier,
  );
  await io.usage.closeReport(row.tenant_id, periodStart, pending);
}

function sameEntitlements(have, want) {
  if (have === null || typeof have !== "object") return false;
  const keys = new Set([...Object.keys(have), ...Object.keys(want)]);
  return [...keys].every((k) => have[k] === want[k]);
}

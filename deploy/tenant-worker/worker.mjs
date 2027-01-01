/**
 * The tenant worker: one workspace server per tenant, each a Durable Object.
 *
 * This file does sockets and storage plumbing and nothing else. The Worker routes a WebSocket
 * upgrade to the tenant's object; the object accepts the server half of a `WebSocketPair` and
 * hands it to the Citadel node running inside it (`server-wasm`, the same workspace kernel the
 * native server runs). The node's sessions and ratchets are in memory, so an evicted object drops
 * its clients and they reconnect; its accounts and workspace data are in the object's SQLite
 * storage, so they are there when they do.
 *
 * Each object instantiates the wasm module for itself (control/tenant-node.mjs): objects can share
 * an isolate, and a shared instance would share every Rust global and task queue between tenants.
 */
import { DurableObject } from "cloudflare:workers";
import { dispatch, ioFor, tenantFor } from "./control/dispatch.mjs";
import { config, isWebSocketUpgrade, json, required, socketOriginRefused, turnConfig, upgradeRequired } from "./control/http.mjs";
import { IceMinter } from "./control/ice.mjs";
import { clientAddress, WtEdgeHealthStore, WtPairUsageStore, WtRoutes } from "./control/wt/index.mjs";
import { TurnHealthStore } from "./control/turn/health.mjs";
import { Provisioning } from "./control/provisioning.mjs";
import { Meter, periodAt, relayBytes } from "./control/meter.mjs";
import { UsageTable } from "./control/usage-table.mjs";
import { acceptSocket } from "./control/sockets.mjs";
import { enforcedEntitlements, METERING } from "./control/plans.mjs";
import { limitOf } from "./control/entitlement-limits.mjs";
import { runScheduled } from "./control/scheduled.mjs";
import { TenantSignIn } from "./control/tenant-sign-in.mjs";
import { newInstance, startNode } from "./control/tenant-node.mjs";
import { nextAlarm, TenantTelemetry } from "./control/tenant-telemetry.mjs";
import { TenantLinks } from "./control/tenant-links.mjs";
import { SupportStore } from "./control/support-store.mjs";
import { TenantIdentity } from "./control/tenant-identity.mjs";
import { TenantObjectCalls } from "./control/tenant-object-calls.mjs";
import { OAUTH_RATE_LIMIT, OAUTH_RATE_WINDOW_MS, OAuthRateLimit } from "./control/tenant-oauth.mjs";
import { objectPush } from "./control/push/config.mjs";
import { mailboxWake } from "./control/push/mailbox-wake.mjs";
import { ClaimCode } from "./control/claim-code-object.mjs";
import { PairingDropBox, TENANT_BOX } from "./control/pairing-dropbox.mjs";

export { PairingShard } from "./control/pairing-shard.mjs";

const FLUSH_MS = METERING.flush_seconds * 1000;
/** Periods `usage()` reports: the current one and the one before, whose final totals the monitor may not have seen. */
const REPORTED_PERIODS = 2;

// Which face a request is for -- the control plane or a tenant's object -- is decided in
// `control/dispatch.mjs`; a tenant's object is reached only while the registry says it is active.
// The Cron triggers (wrangler.toml [triggers]) run the relay check and the usage monitor (control/scheduled.mjs).
export default {
  fetch: (request, env) => dispatch(request, env),
  scheduled: (controller, env) => runScheduled(controller.cron, ioFor(env), config(env), turnConfig(env)),
};

export class WorkspaceServerV2 extends TenantObjectCalls(DurableObject) {
  constructor(ctx, env) {
    super(ctx, env); // sets this.ctx and this.env
    this.wasm = null;
    this.server = null;
    this.exit = null;
    this.accepted = 0;
    // What the control plane gave this tenant (its master password, its entitlements), read before
    // any request is delivered. One key-value entry, apart from the node's `citadel_*` SQL tables.
    this.provisioning = new Provisioning(ctx.storage, { registrationNames: () => required(env, "REGISTRATION_NAMES") });
    // Metered usage (control/meter.mjs), resumed from this period's persisted totals.
    this.usageTable = new UsageTable(ctx.storage.sql);
    this.meter = null;
    // Sign-in (control/tenant-sign-in.mjs): the OPRF seed, the sign-in settings, the admission check.
    this.signIn = new TenantSignIn(ctx.storage, { random: crypto, turnstile: () => config(env).turnstile, siteKey: () => config(env).turnstileSiteKey, io: { fetch: (u, i) => fetch(u, i) } });
    // The server identity (control/tenant-identity.mjs): its key seed, and the host the node and /.well-known/citadel share.
    this.identity = new TenantIdentity(ctx.storage, { random: crypto, kernelConfig: () => this.provisioning.kernelConfig(), wasm: () => (this.wasm ??= newInstance()) });
    // Relay credentials for GetIceServers (control/ice.mjs), gated on the plan and this period's relay.
    const health = new TurnHealthStore(env.CONTROL_DB);
    this.ice = new IceMinter(turnConfig(env), { fetch: (url, init) => fetch(url, init), nowMs: Date.now, readings: () => health.readings() }, async () => {
      const now = Date.now();
      this.#roll(now);
      return { tenantId: this.provisioning.tenantId(), limits: enforcedEntitlements(this.provisioning.summary().entitlements), bytesIn: relayBytes(await this.wt.metered(this.meter, now)) };
    });
    // The relay WebTransport edge a member's agent measures, and its datagram pairs (control/wt/routes.mjs): same health, each edge's heartbeat, the relay allowance.
    this.wt = new WtRoutes(config(env), { nowMs: Date.now, turnReadings: () => health.readings(), edgeReadings: () => new WtEdgeHealthStore(env.CONTROL_DB).readings(), relayAllowed: () => this.ice.allowed(), pairUsage: new WtPairUsageStore(env.CONTROL_DB) }, () => ({ tenantId: this.provisioning.tenantId(), slug: this.signIn.tenant }));
    // The purge alarm, support reads and the grant mirror (control/tenant-telemetry.mjs).
    this.telemetry = new TenantTelemetry(ctx.storage, {
      server: () => this.#running(), tenantId: () => this.provisioning.tenantId(), grants: new SupportStore(env.CONTROL_DB),
      nowMs: Date.now, wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    });
    this.claimCode = new ClaimCode(this.provisioning, { ready: () => this.telemetry.ready(), nowMs: Date.now, wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) });
    // The secure-links purge (control/tenant-links.mjs) and the pairing drop box's expiry, on the same alarm.
    this.links = new TenantLinks(ctx.storage, { ready: () => this.telemetry.ready() });
    // Wake notices for devices whose app is closed (control/push); delivery backoff on the same alarm.
    this.push = objectPush(ctx.storage.sql, env);
    // What the node tells the object of mailbox deposits and acks (control/push/mailbox-wake.mjs).
    this.mailbox = mailboxWake({ push: this.push, deposited: (deposit) => this.pushDeposited(deposit) });
    this.pairingBox = new PairingDropBox(ctx.storage, TENANT_BOX);
    this.oauthLimit = new OAuthRateLimit(OAUTH_RATE_LIMIT, OAUTH_RATE_WINDOW_MS);
    this.purges = [this.telemetry, this.links, this.push, this.pairingBox];
    ctx.blockConcurrencyWhile(async () => {
      await this.provisioning.load();
      await this.signIn.load();
      await this.identity.load();
      for (const purge of this.purges) await purge.load();
      const now = Date.now();
      const period = periodAt(this.provisioning.summary().entitlements, now);
      this.meter = new Meter(period, this.usageTable.load(period.start), now);
      await this.#arm(false);
    });
  }

  /** RPC from the control plane: this tenant's master password and entitlements. */
  async provision(data) {
    const before = this.provisioning.tenantId();
    await this.provisioning.provision(data, this.server !== null);
    await this.signIn.provisioned(before !== null && before !== data.tenant_id);
    await this.identity.provisioned(before !== null && before !== data.tenant_id);
    this.#roll(Date.now());
    await this.#arm(false);
  }

  /**
   * RPC from the Worker (control/tenant-oauth.mjs): one pq-oauth endpoint request, as the kernel's
   * answer text, or null when `caller` is over its rate.
   */
  /** RPC (tenant-oauth.mjs): whether sign-in here asks for a check, for the consent page; rate-limited as `oauth`. */
  async oauthAdmission(caller) {
    return this.oauthLimit.admits(caller, Date.now()) ? this.admissionRequired() : null;
  }

  async oauth(call, caller) {
    if (!this.oauthLimit.admits(caller, Date.now())) return null;
    const server = await this.telemetry.ready();
    return server.external_apps_http(call.method, call.path, call.authorization ?? undefined, call.origin ?? undefined, call.body);
  }

  /** RPC from the Worker (control/pairing-routes.mjs): one drop-box request, then the alarm for its expiry. */
  async pairing(request) { const answer = await this.pairingBox.serve(request, Date.now()); await this.#arm(false); return answer; }

  /** RPC from the control plane: the plan changed (a new billing period among it). */
  async setEntitlements(entitlements) {
    await this.provisioning.setEntitlements(entitlements);
    this.#roll(Date.now());
    await this.#arm(false);
  }

  /** RPC for the monitor: what this object enforces, its recent periods' totals (flushed now) and its stored bytes. */
  usage() {
    const now = Date.now();
    this.#roll(now);
    this.#flush(now);
    const { entitlements } = this.provisioning.summary();
    return { entitlements, periods: this.usageTable.recent(REPORTED_PERIODS), storage_bytes: this.ctx.storage.sql.databaseSize };
  }

  /** From a mailbox deposit (control/push/tenant-push.mjs `deposited`): wake the device, and arm any backoff. */
  async pushDeposited(deposit) {
    const done = await this.push.deposited(deposit);
    await this.#arm(false);
    return done;
  }

  /** The usage flush (while a socket is open) and the purges. Errors are logged; it re-arms. */
  async alarm() {
    const now = Date.now();
    try {
      this.#roll(now);
      this.#flush(now);
    } catch (e) {
      console.error(`[tenant] usage flush failed: ${e?.stack ?? e}`);
    }
    for (const purge of this.purges) await purge.purgeIfDue(now, this.provisioning.ready());
    await this.#arm(true);
  }

  /** The one alarm, at the earliest of the next flush and each next purge; `replace` or when that is sooner. */
  async #arm(replace) {
    const now = Date.now();
    const due = await Promise.all(this.purges.map((purge) => purge.purgeDue(this.provisioning.ready(), now)));
    const at = nextAlarm(now, this.meter.openCount > 0 ? FLUSH_MS : null, ...due);
    const current = replace ? null : await this.ctx.storage.getAlarm();
    if (at !== null && (current === null || current > at)) await this.ctx.storage.setAlarm(at);
  }

  /** The running node, started now if it is not. */
  async #running() {
    if (this.exit !== null) throw new Error(`workspace server exited: ${this.exit}`);
    if (!this.provisioning.ready()) throw new Error("this workspace has not been provisioned");
    if (this.server === null) {
      await this.provisioning.markStarted();
      if (this.server === null) this.start();
    }
    return this.server;
  }

  /** Closes the metered period when the billing period has moved on, persisting its final totals. */
  #roll(now) {
    this.meter.traffic(this.server?.traffic() ?? null);
    const closed = this.meter.adopt(periodAt(this.provisioning.summary().entitlements, now), now);
    if (closed) this.usageTable.save(closed, now);
  }

  #flush(now) {
    this.meter.traffic(this.server?.traffic() ?? null);
    this.usageTable.save(this.meter.snapshot(now), now);
  }

  start() {
    const t0 = Date.now();
    this.wasm ??= newInstance();
    this.server = startNode(this.wasm, this.env, {
      config: this.provisioning.kernelConfig(),
      storage: this.storage(),
      ice: { mint: (memberId) => this.ice.mint(memberId), wtRoute: (memberId) => this.wt.route(memberId), pair: (request) => this.wt.pairs.mint(request) },
      signIn: this.signIn,
      grants: this.telemetry.grantHost(),
      plan: () => enforcedEntitlements(this.provisioning.summary().entitlements),
      meter: () => (this.#roll(Date.now()), this.meter),
      onExit: (outcome) => {
        this.exit = outcome;
        console.error(`[tenant] node exited: ${outcome}`);
      },
      identity: this.identity.host(),
      publishing: this.publishing(), billingPortal: () => this.billingPortal(),
      upgradeCheckout: (plan) => this.upgradeCheckout(plan),
      push: this.push.host(),
      mailbox: this.mailbox,
    });
    console.log(`[tenant] node started in ${Date.now() - t0} ms`);
  }

  async fetch(request) {
    // Stats are an RPC the Worker gates (dispatch.mjs); a request is served only as a socket.
    if (!isWebSocketUpgrade(request)) return upgradeRequired();
    const cfg = config(this.env);
    const foreign = socketOriginRefused(request, cfg);
    if (foreign) return foreign;
    const address = clientAddress(request, cfg.edgeSecrets);
    if (address.refusal) return address.refusal;
    if (this.exit !== null) return new Response(`workspace server exited: ${this.exit}`, { status: 503 });
    if (!this.provisioning.ready()) return new Response("this workspace has not been provisioned", { status: 503 });
    this.signIn.serving(tenantFor(new URL(request.url), config(this.env)));
    const limits = enforcedEntitlements(this.provisioning.summary().entitlements);
    this.#roll(Date.now());
    if (!this.meter.admits(limitOf(limits, "connections_max"))) {
      const detail = `this workspace allows ${limits.connections_max} connections at once`;
      return json({ error: "connection-limit", detail }, 503, { "retry-after": "30" });
    }
    await this.#running();
    this.accepted += 1;
    const client = acceptSocket({
      node: this.server, signIn: this.signIn, meter: this.meter, id: this.accepted, maxFrameBytes: limits.max_frame_bytes,
      ip: address.ip, now: Date.now, onIdle: () => this.#flush(Date.now()),
    });
    await this.#arm(false);
    return new Response(null, { status: 101, webSocket: client });
  }
}

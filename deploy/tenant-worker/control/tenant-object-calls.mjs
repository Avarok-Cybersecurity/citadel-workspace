/**
 * The tenant object's calls that read its parts and keep no state of their own: discovery, the
 * control plane's and the monitor's RPC, the node's storage, billing portal and upgrade Checkout. A mixin over the
 * object's base class, so worker.mjs keeps the lifecycle (sockets, alarm, metering) and these stay
 * methods of the same object, reached by the same RPC names.
 */
import { ioFor } from "./dispatch.mjs";
import { config } from "./http.mjs";
import { objectStats } from "./object-stats.mjs";
import { authVersions } from "./auth-versions.mjs";
import { newInstance, nodeStorage } from "./tenant-node.mjs";
import { tenantPortal } from "./billing-portal.mjs";
import { upgradeCheckout } from "./upgrade-checkout.mjs";
import { publishedHost } from "./publishing/host.mjs";
import { slugHost } from "./tenant-domains.mjs";

export const TenantObjectCalls = (Base) => class extends Base {
  /** RPC for discovery (dispatch.mjs): whether this workspace requires a check to sign in. */
  admissionRequired() {
    return this.signIn.required();
  }

  /** RPC for discovery: the `/.well-known/citadel` bytes, or null (logged) without a server key. */
  wellKnown() {
    return this.identity.document(Math.floor(Date.now() / 1000));
  }

  /** RPC from the control plane (tenant-domains.mjs): a custom domain was attached. */
  async setDomains(identity) {
    await this.provisioning.setIdentity(identity);
    this.identity.domainsChanged(this.server !== null);
  }

  /** RPC from the control plane (control/support.mjs), once it has verified a signed support request. */
  supportListTelemetry(query, nowMs) {
    return this.telemetry.supportRead(query, nowMs);
  }

  /** RPC from the control plane (claim-reissue.mjs): whether the workspace is claimed, and its code's hash. */
  claimState() {
    return this.claimCode.state();
  }

  /** RPC from the control plane (claim-reissue.mjs), once it has checked the creator's secret. */
  replaceClaimCode(request) {
    return this.claimCode.replace(request);
  }

  /** RPC from the control plane: the D1 name, for an object provisioned without one. */
  async adoptDisplayName(display_name) {
    return this.provisioning.adoptDisplayName(display_name);
  }

  /** This tenant's billing portal, by its provisioned tenant id (control/billing-portal.mjs); the node asks once the kernel admits a member. */
  billingPortal() { return tenantPortal(ioFor(this.env), config(this.env), this.provisioning.tenantId()); }

  /** The Checkout moving this (Free) tenant onto `plan`, by its provisioned tenant id (control/upgrade-checkout.mjs); asked as `billingPortal` is. */
  upgradeCheckout(plan) { return upgradeCheckout(ioFor(this.env), config(this.env), this.provisioning.tenantId(), plan); }

  /** This tenant's published pages, for the node (control/publishing/host.mjs). */
  publishing() {
    const cfg = config(this.env);
    return publishedHost({
      domain: cfg.publishedDomain, intake: this.env.PUBLISHED, store: ioFor(this.env).publishedPages, nowMs: Date.now,
      // Read at each call: the object learns its slug from the first request that reaches it.
      tenant: () => ({ slug: this.signIn.tenant, tenantId: this.provisioning.tenantId(), host: slugHost(cfg, this.signIn.tenant) }),
    });
  }

  /** RPC for the monitor: the stored accounts counted by auth-record version (read-only; no HTTP route). */
  authVersions() {
    return authVersions(this.ctx.storage.sql, (this.wasm ??= newInstance()));
  }

  /** The object's SQLite storage as the node's backend sees it (control/tenant-node.mjs). */
  storage() {
    return nodeStorage(this.ctx.storage, () => this.provisioning.summary().entitlements);
  }

  /** RPC, for the local proofs only: the Worker calls it when TENANT_DIAGNOSTICS is on (dispatch.mjs). */
  stats() {
    return objectStats(this);
  }
};

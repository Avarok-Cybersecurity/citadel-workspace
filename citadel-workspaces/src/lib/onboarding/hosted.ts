import { pageTenantDomain } from '@/lib/deployment/page-meta';

/**
 * Whether `serverAddress` (`host` or `host:port`, as the wizard holds it) is a workspace Avarok
 * hosts: the tenant domain itself or any `<slug>.<tenant domain>`. Avarok's terms are shown, and
 * accepted, only there; a server someone runs themselves is not Avarok's to put terms on.
 */
export function isHostedUnder(serverAddress: string, tenantDomain: string): boolean {
  const host: string = serverAddress.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').split(/[/:]/)[0] ?? '';
  return host === tenantDomain || host.endsWith(`.${tenantDomain}`);
}

/** isHostedUnder this page's tenant domain (page-meta.ts). */
export function isAvarokHosted(serverAddress: string): boolean {
  return isHostedUnder(serverAddress, pageTenantDomain());
}

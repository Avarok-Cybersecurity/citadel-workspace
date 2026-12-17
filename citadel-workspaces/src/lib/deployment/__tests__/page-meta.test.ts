/**
 * The deployment's meta tags, read from real parsed pages (DOMParser), as a server leaves them.
 */
import { describe, expect, it } from 'vitest';
import { readBilling, readDeployment, readTenantDomain, readTurnstileSiteKey, type MetaSource } from '../page-meta';
import { isTenantHost, isTenantHostOf, normalizeWorkspaceAddress } from '@/lib/workspace-address';
import { isAvarokHosted } from '@/lib/onboarding/hosted';
import { workspaceHostFor } from '@/lib/onboarding/slug';

const page = (tags: Readonly<Record<string, string>>): MetaSource =>
  new DOMParser().parseFromString(
    `<head>${Object.entries(tags).map(([n, c]) => `<meta name="${n}" content="${c}">`).join('')}</head>`,
    'text/html',
  );

/** Serve THIS page (jsdom's document) with `domain` as its tenant domain, as the Worker would. */
function servedAs(domain: string): void {
  document.head.querySelectorAll('meta[name="citadel-tenant-domain"]').forEach((m) => m.remove());
  const meta: HTMLMetaElement = document.createElement('meta');
  meta.name = 'citadel-tenant-domain';
  meta.content = domain;
  document.head.appendChild(meta);
}

describe('the tenant domain', () => {
  it('is what the page says', () => {
    expect(readTenantDomain(page({ 'citadel-tenant-domain': 'staging.avarok.net' }))).toBe('staging.avarok.net');
  });
  it('is an error when the page was served without it, never production by default', () => {
    expect(() => readTenantDomain(page({}))).toThrow(/citadel-tenant-domain/);
    expect(() => readTenantDomain(page({ 'citadel-tenant-domain': '' }))).toThrow(/citadel-tenant-domain/);
  });
  it('refuses a value that is not a domain', () => {
    for (const bad of ['localhost', 'https://work.avarok.net', 'work.avarok.net/x', 'WORK.avarok.net', '.work.avarok.net']) {
      expect(() => readTenantDomain(page({ 'citadel-tenant-domain': bad })), bad).toThrow(/not a valid value/);
    }
  });
});

describe('a tenant host is derived from the tenant domain', () => {
  it('on staging: a staging host is one, a production host is not', () => {
    expect(isTenantHostOf('acme.staging.avarok.net', 'staging.avarok.net')).toBe(true);
    expect(isTenantHostOf('acme.work.avarok.net', 'staging.avarok.net')).toBe(false);
    expect(isTenantHostOf('a.b.staging.avarok.net', 'staging.avarok.net')).toBe(false);
  });
  it('on production: the reverse', () => {
    expect(isTenantHostOf('acme.work.avarok.net', 'work.avarok.net')).toBe(true);
    expect(isTenantHostOf('acme.staging.avarok.net', 'work.avarok.net')).toBe(false);
  });
  it('escapes the domain: a dot matches only a dot', () => {
    expect(isTenantHostOf('acme.workXavarokXnet', 'work.avarok.net')).toBe(false);
  });
  it("follows the page's meta tag", () => {
    servedAs('staging.avarok.net');
    expect(isTenantHost('acme.staging.avarok.net')).toBe(true);
    expect(isTenantHost('acme.work.avarok.net')).toBe(false);
    expect(normalizeWorkspaceAddress('acme.staging.avarok.net')).toBe('acme.staging.avarok.net');
    expect(normalizeWorkspaceAddress('acme.work.avarok.net')).toBe('acme.work.avarok.net:12400');
    expect(isAvarokHosted('acme.staging.avarok.net')).toBe(true);
    expect(isAvarokHosted('acme.work.avarok.net')).toBe(false);
    expect(workspaceHostFor('acme')).toBe('acme.staging.avarok.net');
    servedAs('work.avarok.net');
    expect(isTenantHost('acme.work.avarok.net')).toBe(true);
    expect(isTenantHost('acme.staging.avarok.net')).toBe(false);
  });
  it('throws when the page has no tenant domain', () => {
    document.head.querySelectorAll('meta[name="citadel-tenant-domain"]').forEach((m) => m.remove());
    expect(() => isTenantHost('acme.work.avarok.net')).toThrow(/citadel-tenant-domain/);
  });
});

describe('the other tags', () => {
  it('the Turnstile site key is the deployment\'s, and required', () => {
    expect(readTurnstileSiteKey(page({ 'citadel-turnstile-site-key': '0x4AAAAAAFAR1uNZSc7lTBiy' }))).toBe('0x4AAAAAAFAR1uNZSc7lTBiy');
    expect(() => readTurnstileSiteKey(page({}))).toThrow(/citadel-turnstile-site-key/);
  });
  it('the deployment is production, staging, or empty off the Worker; anything else is an error', () => {
    expect(readDeployment(page({ 'citadel-deployment': 'staging' }))).toBe('staging');
    expect(readDeployment(page({ 'citadel-deployment': 'production' }))).toBe('production');
    expect(readDeployment(page({ 'citadel-deployment': '' }))).toBeUndefined();
    expect(readDeployment(page({}))).toBeUndefined();
    expect(() => readDeployment(page({ 'citadel-deployment': 'prod' }))).toThrow(/citadel-deployment/);
  });
  it('billing is enabled or disabled, and required', () => {
    expect(readBilling(page({ 'citadel-billing': 'disabled' }))).toBe('disabled');
    expect(readBilling(page({ 'citadel-billing': 'enabled' }))).toBe('enabled');
    expect(() => readBilling(page({}))).toThrow(/citadel-billing/);
    expect(() => readBilling(page({ 'citadel-billing': 'off' }))).toThrow(/citadel-billing/);
  });
});

// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';
import { devPageMetaPlugin, fillPageMeta, servesIndex } from '../dev-page-meta';

const INDEX: string = readFileSync(join(__dirname, '..', '..', '..', 'index.html'), 'utf8');

describe('the dev and preview page meta', () => {
  it('fills the empty tag in the real index.html, and leaves every other one empty', () => {
    const out: string = fillPageMeta(INDEX, { 'citadel-tenant-domain': 'work.avarok.net' });
    expect(out).toContain('name="citadel-tenant-domain" content="work.avarok.net"');
    for (const name of ['citadel-turnstile-site-key', 'citadel-deployment', 'citadel-billing', 'citadel-control-plane']) {
      expect(out).toContain(`name="${name}" content=""`);
    }
  });
  it('ships index.html with every deployment tag empty, so no server inherits another value', () => {
    for (const name of ['citadel-tenant-domain', 'citadel-turnstile-site-key', 'citadel-deployment', 'citadel-billing']) {
      expect(INDEX).toContain(`name="${name}" content=""`);
    }
  });
  it('refuses a tag index.html does not have, and a value that could close the attribute', () => {
    expect(() => fillPageMeta(INDEX, { 'citadel-nothing': 'x' })).toThrow(/no empty/);
    expect(() => fillPageMeta(INDEX, { 'citadel-tenant-domain': 'a" onload="x' })).toThrow(/attribute-safe/);
  });
  it('answers the page and SPA navigations with index.html, and files as files', () => {
    expect(servesIndex('/', '*/*')).toBe(true);
    expect(servesIndex('/index.html', '*/*')).toBe(true);
    expect(servesIndex('/create?x=1', 'text/html,application/xhtml+xml')).toBe(true);
    expect(servesIndex('/create', '*/*')).toBe(false);
    expect(servesIndex('/assets/index-abc.js', 'text/html')).toBe(false);
    expect(servesIndex('/sw.js', '*/*')).toBe(false);
  });
  it('is the plugin vite runs for dev and preview only, filling the page it serves', () => {
    const plugin: Plugin = devPageMetaPlugin({ 'citadel-tenant-domain': 'work.avarok.net' }, () => INDEX);
    expect(plugin.apply).toBe('serve');
    const transform: unknown = plugin.transformIndexHtml;
    if (typeof transform !== 'function') throw new Error('transformIndexHtml is not a function');
    expect(transform(INDEX)).toContain('name="citadel-tenant-domain" content="work.avarok.net"');
  });
});

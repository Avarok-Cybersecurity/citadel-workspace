/**
 * Every Chromium this suite launches starts with the two variables Chromium
 * would otherwise add to its own environment. Without them glibc 2.39 frees an
 * `environ` copy under a concurrent `getenv`, and the browser dies at launch
 * with a General Protection Fault (see chromium-env.ts).
 *
 * A launch site that forgets the env reopens the crash for that spec alone, so
 * the second block reads every launch site rather than trusting a list.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromiumLaunchEnv, CHROMIUM_STARTUP_ENV } from '../chromium-env.js';

describe('chromiumLaunchEnv', () => {
  it('adds both startup variables when the base has neither', () => {
    const env = chromiumLaunchEnv({ PATH: '/usr/bin' });
    expect(env).toEqual({ PATH: '/usr/bin', ...CHROMIUM_STARTUP_ENV });
  });

  it('keeps an existing bus address, as Chromium itself does', () => {
    const env = chromiumLaunchEnv({ DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus' });
    expect(env.DBUS_SESSION_BUS_ADDRESS).toBe('unix:path=/run/user/1000/bus');
  });

  it('sets FC_FONTATIONS to the value Chromium overwrites it with', () => {
    expect(chromiumLaunchEnv({ FC_FONTATIONS: '0' }).FC_FONTATIONS).toBe('1');
  });

  it('drops undefined entries and does not mutate its input', () => {
    const base: Record<string, string | undefined> = { HOME: '/home/runner', UNSET: undefined };
    const env = chromiumLaunchEnv(base);
    expect('UNSET' in env).toBe(false);
    expect(base).toEqual({ HOME: '/home/runner', UNSET: undefined });
  });
});

const SUITE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const LAUNCH = /chromium\.launch\(|launchOptions:/g;
const REQUIRED = 'env: chromiumLaunchEnv(process.env)';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name: string): string[] => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : sourceFiles(path);
    return path.endsWith('.ts') ? [path] : [];
  });
}

/** The text of the object literal that opens at or after `from`. */
function optionsObject(text: string, from: number): string {
  const open = text.indexOf('{', from);
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++;
    if (text[i] === '}' && --depth === 0) return text.slice(open, i + 1);
  }
  throw new Error(`unbalanced options object at offset ${from}`);
}

function launchSites(): { site: string; options: string }[] {
  const files = [...sourceFiles(join(SUITE_ROOT, 'src')), join(SUITE_ROOT, 'playwright.config.ts')];
  return files.flatMap((file: string) => {
    const text = readFileSync(file, 'utf8');
    return [...text.matchAll(LAUNCH)].map((m: RegExpMatchArray) => ({
      site: `${relative(SUITE_ROOT, file)}:${text.slice(0, m.index).split('\n').length}`,
      options: optionsObject(text, m.index ?? 0),
    }));
  });
}

describe('launch sites', () => {
  it('finds the launch sites it is guarding', () => {
    expect(launchSites().length).toBeGreaterThanOrEqual(16);
  });

  it(`every launch passes ${REQUIRED}`, () => {
    const missing = launchSites().filter(({ options }) => !options.includes(REQUIRED));
    expect(missing.map(({ site }) => site)).toEqual([]);
  });
});

describe('the CI browser install', () => {
  const action = readFileSync(join(SUITE_ROOT, '..', '.github', 'actions', 'install-chromium', 'action.yml'), 'utf8');

  it('gives every later step the same two variables, for the gates that launch without this helper', () => {
    const { DBUS_SESSION_BUS_ADDRESS: bus, FC_FONTATIONS: fontations } = CHROMIUM_STARTUP_ENV;
    const written = `          echo "DBUS_SESSION_BUS_ADDRESS=\${DBUS_SESSION_BUS_ADDRESS:-${bus}}"
          echo "FC_FONTATIONS=${fontations}"
        } >>"$GITHUB_ENV"`;
    expect(action).toContain(written);
  });
});

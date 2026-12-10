/**
 * The environment every Chromium this suite launches starts with.
 *
 * Chromium adds two variables to its own environment at startup:
 * `DBUS_SESSION_BUS_ADDRESS=disabled:` (content_main.cc, only if unset) and
 * `FC_FONTATIONS=1` (content_main_runner_impl.cc). Adding a variable makes
 * glibc allocate a copy of `environ`; every later addition reallocs that copy
 * and frees the old one. Ubuntu 24.04's glibc 2.39 `getenv` takes no lock, so
 * a thread already inside `getenv` (the resolver's res_ninit, libdbus) walks
 * freed memory. On CI that was a General Protection Fault at launch, `getenv`
 * dereferencing a PartitionAlloc freelist word (0x004a080000000000).
 *
 * With both variables already present, Chromium's two additions become a
 * no-op and an in-place replace, glibc never owns an `environ` copy, and the
 * first later addition copies the original array instead of freeing one.
 */
export const CHROMIUM_STARTUP_ENV = {
  DBUS_SESSION_BUS_ADDRESS: 'disabled:',
  FC_FONTATIONS: '1',
} as const;

export type LaunchEnv = Record<string, string>;

export function chromiumLaunchEnv(base: Readonly<Record<string, string | undefined>>): LaunchEnv {
  const env: LaunchEnv = {};
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined) env[name] = value;
  }
  // Chromium never overrides an existing bus address, so neither do we.
  env.DBUS_SESSION_BUS_ADDRESS ??= CHROMIUM_STARTUP_ENV.DBUS_SESSION_BUS_ADDRESS;
  env.FC_FONTATIONS = CHROMIUM_STARTUP_ENV.FC_FONTATIONS;
  return env;
}

/**
 * Is ring compiled anywhere, and is aws-lc kept out of the browser's wasm? Pure: the cargo and git
 * runs are made by scripts/check-tls-provider-is-aws-lc.mjs, which hands each result here.
 *
 * Every TLS connection is post-quantum on aws-lc-rs (docs/plans/aws-lc-rs.md), and ring, which has
 * no post-quantum group, is removed entirely. A lock may still list ring with nothing compiling it
 * (a weak `ring?/...` feature, cargo#10801), so a lock is judged by `cargo tree -i ring` for each
 * target a release builds, not by its text.
 */

/** The targets the release builds natively. `--target all` is not one: it would count
 * quinn-proto's wasm-only ring, which the browser build never compiles either. */
export const NATIVE_TARGETS = [
  'x86_64-unknown-linux-gnu',
  'x86_64-unknown-linux-musl',
  'aarch64-unknown-linux-gnu',
  'aarch64-apple-darwin',
  'x86_64-apple-darwin',
  'x86_64-pc-windows-msvc',
];

/** The packages that run in a browser or a Worker: no aws-lc (C), no ring, in their trees. */
export const WASM_PACKAGES = [
  { dir: 'deploy/tenant-worker', packages: ['citadel-tenant-server-wasm', 'citadel-tenant-proof-client'] },
  {
    dir: 'citadel-internal-service',
    packages: ['citadel-internal-service-wasm-agent', 'citadel-internal-service-wasm-client', 'intersession-layer-messaging'],
  },
];

export const WASM_FORBIDDEN = ['ring', 'aws-lc-sys', 'aws-lc-rs'];

/**
 * What `cargo tree -i <crate>` says about one lock and target: null when `crate` is compiled
 * nowhere in it, else the reason. A crate the lock does not hold is "did not match" (any other
 * specification that matches nothing, a `-p` gone stale, is a failure); one it holds that nothing
 * compiles prints nothing.
 */
export function treeFinding(crate, { status, stdout, stderr }) {
  if (stderr.includes(`specification \`${crate}\` did not match any packages`)) return null;
  if (status !== 0) return `cargo tree failed: ${stderr.trim().split('\n').slice(-3).join(' | ')}`;
  const tree = stdout.trim();
  return tree === '' ? null : `compiled through:\n      ${tree.split('\n').slice(0, 12).join('\n      ')}`;
}

/** Source lines that name ring's rustls provider, from `git grep -n` output. */
export function ringProviderUses(gitGrep) {
  return gitGrep.split('\n').filter((line) => /crypto::ring\b|crypto::\{[^}]*\bring\b|\bring::default_provider\b/.test(line));
}

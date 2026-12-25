// The UI's VPN build flag (docs/plans/vpn/09-build-flag.md §9.3): `__VPN__` in the bundle, from
// CITADEL_VPN when vite builds. Off unless CITADEL_VPN is "1", the way the `vpn` cargo feature is
// off unless named; any value but "0", "1" or none is refused rather than guessed at.
//
// THE SECTION'S MARKER. The VPN section's own chunk holds VPN_UI_MARKER in code it runs (a
// data-surface attribute on its root element), and the app reaches that chunk only through
// `if (__VPN__) lazy(() => import(...))`, so a build with the flag off holds neither the chunk nor
// the string. scripts/check-vpn-ui-bundle.mjs scans a dist/ for it, absent or present per the flag.
// One prefix for every VPN marker: citadel-protocol/ci/vpn-build-flag-core.mjs VPN_MARKER_PREFIX.
export const VPN_UI_MARKER = 'citadel-vpn-surface:ui-section';
export const VPN_FLAG_ENV = 'CITADEL_VPN';

/** Whether the build includes the VPN section, from CITADEL_VPN's value. */
export function vpnFlag(value) {
  if (value === undefined || value === '' || value === '0') return false;
  if (value === '1') return true;
  throw new Error(`${VPN_FLAG_ENV} is "0" or "1" (or unset, which is "0"), not ${JSON.stringify(value)}`);
}

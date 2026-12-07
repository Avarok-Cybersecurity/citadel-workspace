/**
 * An install record for tests and harness scenarios: plain data with no file reads, so a browser
 * scenario can build the same installs the marketplace tests do.
 */
import type { AppInstall, InstallScope } from 'citadel-workspace-client-ts';

export const PUBLISHER_KEY: string = 'ab'.repeat(1952);

export function installOf(appId: string, scope: InstallScope, extra: Partial<AppInstall> = {}): AppInstall {
  return {
    id: `install-${appId}`, app_id: appId, version: '1.4.0', manifest_sha256: '1'.repeat(64), artifact_sha256: '0'.repeat(64),
    pinned_publisher_key: PUBLISHER_KEY, scope, granted: ['canvas'],
    details: { host_network_hosts: [], server_network_hosts: [], ihttp_routes: [], ihttp_call_targets: [], ihttp_p2p_routes: [], topics: [] },
    installed_by: 'alice', installed_at_ms: 1n, state: 'Active', previous: null, injected_header_into: [],
    source: { Global: { catalogue_version: 1n } }, ...extra,
  };
}

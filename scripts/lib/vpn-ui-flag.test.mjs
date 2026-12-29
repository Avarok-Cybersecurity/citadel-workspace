// node --test scripts/lib/vpn-ui-flag.test.mjs: the UI's VPN flag and where its section is named.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VPN_UI_MARKER, vpnFlag } from '../../citadel-workspaces/src/build/vpn-flag.mjs';
import { VPN_MARKER_PREFIX } from '../../citadel-protocol/ci/vpn-build-flag-core.mjs';
import { sectionFiles } from '../check-vpn-ui-bundle.mjs';

test('the flag is off unless CITADEL_VPN is "1", and a value it cannot mean is refused', () => {
  assert.equal(vpnFlag(undefined), false);
  assert.equal(vpnFlag(''), false);
  assert.equal(vpnFlag('0'), false);
  assert.equal(vpnFlag('1'), true);
  assert.throws(() => vpnFlag('true'), /CITADEL_VPN is "0" or "1"/);
  assert.throws(() => vpnFlag('yes'), /not "yes"/);
});

test('the UI marker is one of the VPN markers every scan looks for', () => {
  assert.ok(VPN_UI_MARKER.startsWith(VPN_MARKER_PREFIX));
});

test('the section exists once a source names its marker, by value or by constant', () => {
  assert.deepEqual(sectionFiles([{ file: 'a.tsx', text: 'export const A = 1;' }]), []);
  assert.deepEqual(sectionFiles([{ file: 'v.tsx', text: `<div data-surface="${VPN_UI_MARKER}" />` }]), ['v.tsx']);
  assert.deepEqual(sectionFiles([{ file: 'w.tsx', text: 'import { VPN_UI_MARKER } from "x";' }]), ['w.tsx']);
});

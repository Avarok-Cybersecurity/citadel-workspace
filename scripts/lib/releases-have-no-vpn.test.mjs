import assert from 'node:assert/strict';
import test from 'node:test';
import { PACKAGES, PREVIEW, vpnReleaseFindings } from './releases-have-no-vpn.mjs';

const preview = { file: PREVIEW, text: `
    env:
      CITADEL_VPN: '1'
    run: ./scripts/build-agent-unix.sh x86_64-unknown-linux-musl --vpn-preview
` };
const packages = { file: PACKAGES, text: `
        pattern: bin-vpn-helper-x86_64-unknown-linux-musl
        VPN_HELPER: \${{ steps.vpn-helper.outputs.path }}
` };
const findings = (...others) => vpnReleaseFindings([preview, packages, ...others]);
const release = (text) => ({ file: '.github/workflows/release-agent.yml', text });

test('the preview alone turns the VPN on', () => {
  assert.deepEqual(findings(release('run: ./scripts/build-agent-unix.sh "$TARGET"\n# VPN_HELPER: later\nVPN_HELPER: ""\nCITADEL_VPN: "0"\n')), []);
});

for (const [name, planted] of Object.entries({
  'an agent built with it': 'run: ./scripts/build-agent-unix.sh "$TARGET" --vpn-preview\n',
  'the same over two lines': 'run: ./scripts/build-agent-unix.sh "$TARGET" \\\n  --vpn-preview\n',
  'a helper in the package': 'VPN_HELPER: dl/citadel-vpn-helper\n',
  'a helper from a shell': 'run: VPN_HELPER=dl/h ./scripts/package-linux-agent.sh a b c\n',
  'a page built with it': "CITADEL_VPN: '1'\n",
})) {
  test(`a release with ${name} is refused`, () => {
    const found = findings(release(planted));
    assert.equal(found.length, 1);
    assert.match(found[0], /^\.github\/workflows\/release-agent\.yml /);
  });
}

test('a helper from anywhere but the build leg is refused, in the packages and in the preview', () => {
  const swapped = { ...packages, text: packages.text.replace('${{ steps.vpn-helper.outputs.path }}', 'dl/other') };
  assert.match(vpnReleaseFindings([preview, swapped]).join('\n'), /does not take the VPN helper its build leg made[^]*puts the VPN helper in the packages/);
  const downloaded = { ...packages, text: packages.text.replace('bin-vpn-helper-', 'any-') };
  assert.equal(vpnReleaseFindings([preview, downloaded]).length, 1);
  assert.equal(vpnReleaseFindings([{ ...preview, text: `${preview.text}\nVPN_HELPER: dl/h\n` }, packages]).length, 1);
});

test('a preview that could publish is refused', () => {
  for (const planted of ['run: gh release upload x y\n', 'permissions:\n  contents: write\n']) {
    assert.equal(vpnReleaseFindings([{ file: PREVIEW, text: preview.text + planted }, packages]).length, 1, planted);
  }
});

test('a check that would hold nothing says so', () => {
  assert.equal(vpnReleaseFindings([packages]).length, 1);
  assert.equal(vpnReleaseFindings([preview]).length, 1);
  assert.equal(vpnReleaseFindings([{ file: PREVIEW, text: '' }, packages]).length, 2);
});

/**
 * Adding a device by QR code: two pages pair over a code read by a camera (the browser's
 * BarcodeDetector and the bundled decoder), the digits match, the flow completes, and a hello
 * changed in transit ends with nothing sealed. A handover ends only on the new primary's proof
 * through the drop box; a changed proof, or none, keeps the root on the approving device. Desktop and phone, light and dark, reduced motion:
 * touch-sized, inside the viewport, no serious or critical axe finding.
 */
import { runMatrix } from './lib/polish-harness/run-checks.mjs';
import { DEVICE_PAIRING_CHECKS } from './lib/polish-harness/checks-device-pairing.mjs';
import { APPROVER_SIGN_IN_CHECKS } from './lib/polish-harness/checks-approver-sign-in.mjs';

const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const MOTIONS = [{ name: 'reduced', reducedMotion: 'reduce', tier: 'full' }];

process.exit(await runMatrix({ ...DEVICE_PAIRING_CHECKS, ...APPROVER_SIGN_IN_CHECKS }, { viewports: VIEWPORTS, motions: MOTIONS }));

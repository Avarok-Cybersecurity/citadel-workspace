/**
 * Adding a device by QR code: two pages pair over a code read by a camera (the browser's
 * BarcodeDetector and the bundled decoder), the digits match, the flow completes, and a hello
 * changed in transit ends with nothing sealed. Desktop and phone, light and dark, reduced motion:
 * touch-sized, inside the viewport, no serious or critical axe finding.
 */
import { runMatrix } from './lib/polish-harness/run-checks.mjs';
import { DEVICE_PAIRING_CHECKS } from './lib/polish-harness/checks-device-pairing.mjs';

const VIEWPORTS = [{ width: 1280, height: 800 }, { width: 390, height: 844 }];
const MOTIONS = [{ name: 'reduced', reducedMotion: 'reduce', tier: 'full' }];

process.exit(await runMatrix(DEVICE_PAIRING_CHECKS, { viewports: VIEWPORTS, motions: MOTIONS }));

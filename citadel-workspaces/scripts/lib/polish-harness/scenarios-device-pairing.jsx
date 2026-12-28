/**
 * Adding a device by QR code: the new device's screen, the approving device's dialog, and the
 * devices list. Real components and the real drop box client, flows and camera code; the agents
 * are the deterministic stand-ins (src/test-utils/device-pairing-fakes.ts), and the drop box
 * answers from the check itself (page.route), keeping the worker's rules. The real agent and
 * server path is the agent lane's own end-to-end test.
 *
 * `?decoder=wasm` makes the approving page read with the bundled decoder even where the browser
 * has a BarcodeDetector, so both readers are exercised. `?primary=1` makes the new device the one
 * a handover hands the root to: its agent answers with the proof the old primary needs.
 * `?signin=begin|confirm` makes the approver's agent want a sign-in before that step.
 */
import { useMemo, useState } from 'react';
import { SignInWithDevice } from '@/components/devices/SignInWithDevice';
import { defaultDeviceLabel } from '@/components/sign-in/default-key-label';
import { AddDeviceDialog } from '@/components/devices/AddDeviceDialog';
import { DevicesSection } from '@/components/devices/DevicesSection';
import { httpDropBox } from '@/lib/device-pairing/drop-box';
import { pickQrDecoder } from '@/lib/device-pairing/camera/qr-decoder';
import { getDefaultSecuritySettings } from '@/lib/security-utils';
import { AgentRefusal } from '@/lib/device-pairing/agent-ask';
import { fakeApprovingAgent, fakeJoiningAgent, noSignInHere } from '@/test-utils/device-pairing-fakes';

const params = new URLSearchParams(location.search);
const JOINED = { cid: 42n, username: 'alice', serverAddress: 'acme.example:443', primary: params.get('primary') === '1' };
const seenDigests = new Set();

function ports(overrides) {
  return {
    origin: location.origin,
    dropBox: httpDropBox(location.origin, (input, init) => fetch(input, init)),
    signInHere: noSignInHere,
    approvingAgent: () => fakeApprovingAgent('laptop', 'Phone'),
    joiningAgent: () => fakeJoiningAgent(params.get('seed') ?? 'phone', JOINED),
    accountDevices: () => { throw new Error('no devices here'); },
    decoder: () => pickQrDecoder(params.get('decoder') === 'wasm'),
    getUserMedia: navigator.mediaDevices?.getUserMedia ? (c) => navigator.mediaDevices.getUserMedia(c) : null,
    scanIntervalMs: 200,
    timing: { pollMs: 250, deadlineMs: 60_000, offlineMs: 5_000, now: () => Date.now(), wait: (ms) => new Promise((r) => setTimeout(r, ms)) },
    seenDigests,
    ...overrides,
  };
}

function NewDevice() {
  const p = useMemo(() => ports({}), []);
  const [joined, setJoined] = useState(/** @type {import('@/lib/device-pairing/pairing-agent').Joined | null} */ (null));
  return (
    <main className="min-h-screen p-4 flex justify-center bg-background text-foreground">
      <div className="w-full max-w-md">
        <SignInWithDevice ports={p} securitySettings={getDefaultSecuritySettings()} initialLabel={defaultDeviceLabel(navigator.userAgent)} onJoined={setJoined} onBack={() => {}} />
        {joined && <p data-testid="harness-joined">{`Signed in as ${joined.username}`}</p>}
      </div>
    </main>
  );
}

/** `?signin=begin|confirm`: an agent that wants the password ("right") before that step. */
function wantsASignIn(step) {
  const agent = fakeApprovingAgent('laptop', 'Phone');
  let signedIn = false;
  const does = agent[step];
  agent[step] = async (...args) => { if (!signedIn) throw new AgentRefusal('sign in again here first', 'sign-in-needed'); return does(...args); };
  return {
    approvingAgent: () => agent,
    signInHere: {
      quietly: async () => false,
      withProof: async (_cid, proof) => { if (proof.password !== 'right') throw new Error('That password is not right.'); signedIn = true; },
    },
  };
}

function Approver({ handover }) {
  const p = useMemo(() => ports(params.has('signin') ? wantsASignIn(params.get('signin')) : {}), []);
  const [open, setOpen] = useState(true);
  return (
    <main className="min-h-screen p-4 bg-background text-foreground">
      <AddDeviceDialog ports={p} cid={7n} username="alice" handover={handover} open={open} onOpenChange={setOpen} />
    </main>
  );
}

const DEVICES = [
  { device_id_hex: 'a1'.repeat(16), label: 'My iPhone or iPad', fingerprint: 'k7q2-m9xd-4hpt-z3wa', certified_at_s: 1_790_000_000n, revoked: false },
  { device_id_hex: 'b2'.repeat(16), label: 'Work laptop with a rather long name that has to wrap', fingerprint: 'b8re-2nvc-q6ly-t1ok', certified_at_s: 1_790_000_100n, revoked: false },
];

function Devices({ lastDevice }) {
  const p = useMemo(() => ports({
    accountDevices: () => ({
      standing: async () => ({ role: 'Primary', deviceIdHex: null, identityFingerprint: 'w5sj-x0fu-e7gm-r4ci', isLastDevice: lastDevice }),
      list: async () => ({ role: 'Primary', devices: lastDevice ? [] : DEVICES }),
      revoke: async () => ({ revocationEpoch: 1n, published: true, notPublished: null }),
    }),
  }), [lastDevice]);
  return <main className="min-h-screen p-4 bg-background text-foreground"><div className="max-w-xl"><DevicesSection ports={p} cid={7n} username="alice" /></div></main>;
}

export const DEVICE_PAIRING_SCENARIOS = {
  'device-pairing-new': NewDevice,
  'device-pairing-approve': () => <Approver handover={false} />,
  'device-pairing-handover': () => <Approver handover />,
  'device-pairing-devices': () => <Devices lastDevice={false} />,
  'device-pairing-last-device': () => <Devices lastDevice />,
};

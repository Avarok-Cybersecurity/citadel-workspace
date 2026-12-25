/**
 * "What a notification shows" (settings/WakeDisplaySection.tsx) on the real display core, loaded
 * from its served file as the page loads it, and this browser's real IndexedDB. Each scenario
 * keeps its rules under an account of its own, so no check reads another's.
 */
import { WakeDisplaySection } from '@/components/settings/WakeDisplaySection';
import { loadWakeDisplay } from '@/lib/push/wake-display';

const io = {
  core: () => loadWakeDisplay(document, globalThis),
  store: (core) => core.indexedDbStore(indexedDB),
};
const PEOPLE = [
  { id: 'alice', name: 'Alice Liddell' },
  { id: 'bartholomew', name: 'Bartholomew Featherstonehaugh-Montgomery' },
  { id: 'carol', name: 'Carol' },
];

const Section = ({ account }) => (
  <div style={{ padding: 16, maxWidth: 640 }}>
    <WakeDisplaySection io={io} server="acme.example" account={account} people={PEOPLE} />
  </div>
);

export const WAKE_DISPLAY_SCENARIOS = {
  'wake-display': () => <Section account={`harness-${Date.now()}`} />,
};

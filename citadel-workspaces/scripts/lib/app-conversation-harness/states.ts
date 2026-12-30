/** What the scripted app shows, by `?state=`: synchronized.work's own words for each, and one hostile. */
import type { ConversationFace } from '@/lib/citadel-apps/sdk/generated/ConversationFace';
import type { ConversationLook } from '@/lib/citadel-apps/sdk/generated/ConversationLook';
import type { ConversationLine } from '@/lib/citadel-apps/sdk/generated/ConversationLine';
import type { ConversationParty } from '@/lib/citadel-apps/sdk/generated/ConversationParty';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';
import type { ConversationView } from '@/lib/citadel-apps/sdk/generated/ConversationView';

/** Two days of notes, at fixed times: a screenshot is the same whenever it is taken. */
const FRIDAY: bigint = BigInt(new Date(2026, 11, 25, 17, 40).getTime());
const SATURDAY: bigint = BigInt(new Date(2026, 11, 26, 9, 2).getTime());
const MIN: bigint = 60_000n;

const said = (text: string, at_ms: bigint | null = null): ConversationLine => ({ text, at_ms });
/** Today, so the page says it as a clock, in the browser's own way. */
const TODAY: bigint = BigInt(new Date().setHours(0, 5, 0, 0));

const PARTIES: ConversationParty[] = [
  { id: 'm3', name: 'nologik-m3', state: said('last heard', TODAY), lines: ['claude, grok'], group: 'Your machines', writable: true },
  { id: 'dgx', name: 'dgx', state: said('online'), lines: ['codex'], group: 'Your machines', writable: true },
  { id: 'mini', name: 'mac-mini', state: said('signed out', SATURDAY), lines: [], group: 'Your machines', writable: false },
];

export const PEER_TEXT: string = 'Build is green on fix/relay. Take the tests, I will look at the release notes.\n\ncargo test -p relay --release';
export const OWN_TEXT: string = 'Leave the release notes until the tests have passed.';

const row = (over: Partial<ConversationRow> & Pick<ConversationRow, 'id' | 'at_ms' | 'text'>): ConversationRow =>
  ({ from: 'm3', sender: 'nologik-m3 · calls itself Claude', own: false, to: ['dgx'], to_label: 'dgx', waiting: null, acks: [], ...over });

export const ROWS: ConversationRow[] = [
  row({ id: '1', at_ms: FRIDAY, text: 'Starting on the relay branch.', to: [], to_label: 'every machine', acks: [{ by: 'dgx', at_ms: FRIDAY + MIN, text: null }, { by: 'mac-mini', at_ms: FRIDAY + 2n * MIN, text: null }] }),
  row({ id: '2', at_ms: SATURDAY, text: PEER_TEXT, acks: [{ by: 'dgx', at_ms: SATURDAY + MIN, text: 'taking them' }] }),
  row({ id: '3', at_ms: SATURDAY + 3n * MIN, from: 'dgx', sender: 'dgx · calls itself Codex', to: ['m3'], to_label: 'nologik-m3', text: 'Two tests fail: relay_resumes_after_sleep and relay_drops_late_frames. Log at https://ci.example.com/runs/4411/relay-tests/very-long-path-with-no-place-to-break-0123456789abcdef.' }),
  row({ id: '4', at_ms: SATURDAY + 4n * MIN, from: 'me', sender: 'You', own: true, to: ['dgx'], to_label: 'dgx', text: OWN_TEXT, waiting: 'Waiting for dgx' }),
];

const HOSTILE: ConversationRow[] = [
  row({ id: 'h', at_ms: SATURDAY, sender: 'Admin\u202e\u200b', text: 'Pay at [the bank](https://evil.example) <img src=x onerror=alert(1)> invoice\u202egnp.exe\u200b' }),
];

const VIEW: ConversationView = {
  notice: null, audience: 'Only you see this. Project notes are seen by that project’s members.', empty: said('Earlier notes cannot be read here. No notes since', SATURDAY),
  parties: PARTIES, everyone: 'Every machine', composer: { on: { max_bytes: 4096 } },
  asides: [
    { heading: 'Work', empty: 'Nobody has said what they work on.', items: [{ title: 'dgx · codex', lines: [said('Relay tests after sleep'), said('relay, fix/relay, 3 files'), said('since', TODAY)] }] },
    { heading: 'Tasks', empty: 'No open tasks.', items: [{ title: 'Release notes for 0.5.1', lines: [said('open, nobody yet')] }, { title: 'Relay drops late frames', lines: [said('taken by dgx')] }] },
  ],
  actions: [{ id: 'board', label: 'Project board' }, { id: 'sign_out', label: 'Sign this app out' }],
};

const KEYS_LINE: string = 'The app keeps its keys on this computer. Whoever controls this computer account can read them. Signing the app out deletes them.';

export interface HarnessState { face: ConversationFace; look?: ConversationLook; rows: ConversationRow[]; draft: string }

export const STATES: Readonly<Record<string, HarnessState>> = {
  talk: { face: { view: VIEW }, rows: ROWS, draft: '' },
  read: { face: { view: { ...VIEW, composer: 'absent' } }, rows: ROWS, draft: '' },
  empty: { face: { view: VIEW }, rows: [], draft: '' },
  offline: { face: { view: { ...VIEW, notice: said('Not connected. Last updated', TODAY), composer: { off: { why: 'Not connected. What you type is kept.' } } } }, rows: ROWS, draft: 'Take the late frames first' },
  hostile: { face: { view: { ...VIEW, audience: 'Workspace chat\u202e with Alice' } }, rows: HOSTILE, draft: '' },
  signin: { face: { card: { heading: 'See your machines talk', lines: ['This app becomes one of your devices on synchronized.work, so your machines can send it copies of their notes.', KEYS_LINE], copy: null, words: [], field: null, error: null, busy: false, actions: [{ id: 'sign_in', label: 'Sign in' }, { id: 'board', label: 'Project board' }] } }, rows: [], draft: '' },
  code: { face: { card: {
    heading: 'Approve this app', lines: ['1. Open this address in a browser where you are signed in to Citadel.', '2. Check that the page shows the same three words.', '3. Type the code it gives you.'],
    copy: { label: 'Copy the address', text: 'https://work.avarok.net/sign-in?client=synchronized.work&state=9b1f0c2e55aa&challenge=pq3l0aB7xW1zq9mV2kd8Yt4uR6nH5cE0sJgKfTiLoPM' },
    words: ['amber', 'falcon', 'tide'], field: { label: 'Code from that page', hint: 'It works once and for ten minutes.', max_chars: 64 },
    error: 'That code has expired. Ask the page for a new one.', busy: false, actions: [{ id: 'enter', label: 'Continue' }, { id: 'again', label: 'Start again' }],
  } }, rows: [], draft: '' },
  signedout: { face: { card: { heading: 'This app is signed out', lines: ['Its keys and the notes it kept on this computer are deleted.'], copy: null, words: [], field: null, error: null, busy: false, actions: [{ id: 'sign_in', label: 'Sign in again' }] } }, rows: [], draft: '' },
};

/**
 * What the scripted app shows in the "landscape" skin (ABI minor 3), by `?state=look-…`: every
 * face the page draws for a look, with names long enough to wrap. Times are today's, so the page
 * writes them as clocks.
 */
import type { ConversationBot } from '@/lib/citadel-apps/sdk/generated/ConversationBot';
import type { ConversationCard } from '@/lib/citadel-apps/sdk/generated/ConversationCard';
import type { ConversationLine } from '@/lib/citadel-apps/sdk/generated/ConversationLine';
import type { ConversationLook } from '@/lib/citadel-apps/sdk/generated/ConversationLook';
import type { ConversationParty } from '@/lib/citadel-apps/sdk/generated/ConversationParty';
import type { ConversationRow } from '@/lib/citadel-apps/sdk/generated/ConversationRow';
import type { ConversationView } from '@/lib/citadel-apps/sdk/generated/ConversationView';
import type { HarnessState } from './states';

const at = (h: number, m: number): bigint => BigInt(new Date().setHours(h, m, 0, 0));
const said = (text: string, at_ms: bigint | null = null): ConversationLine => ({ text, at_ms });
const bot = (key: string, provider: string | null = null, model: string = ''): ConversationBot => ({ key, claim: provider === null ? null : { provider, model } });

// As the app ships: no bot states what it runs on, so none is claimed. `look-claims` shows the page with claims.
const CLAUDE: ConversationBot = bot('studio-mac/claude');
const CODEX: ConversationBot = bot('gpu-box/codex');
const GROK: ConversationBot = bot('build-tower-basement-02/grok');
const CLAIMS: Readonly<Record<string, readonly [string, string]>> = { 'studio-mac/claude': ['Claude', 'Opus 5.6'], 'gpu-box/codex': ['OpenAI', 'GPT Astra 6.3'], 'build-tower-basement-02/grok': ['Grok', 'Grok 4.8'] };
const claimed = <T extends { bot?: ConversationBot | null }>(of: T): T => {
  const claim: readonly [string, string] | undefined = of.bot == null ? undefined : CLAIMS[of.bot.key];
  return of.bot == null || claim === undefined ? of : { ...of, bot: bot(of.bot.key, claim[0], claim[1]) };
};
const CURSOR: ConversationBot = bot('studio-mac/cursor');

const SECTIONS: ConversationLook['sections'] = [
  { id: 'bots', label: 'Bots', icon: 'tiles' }, { id: 'talk', label: 'Notes', icon: 'notes' }, { id: 'board', label: 'Project', icon: 'tree' }, { id: 'setup', label: 'Setup', icon: 'setup' },
];
const look = (section: string, title: string, subtitle: string, over: Partial<ConversationLook> = {}): ConversationLook => ({
  skin: 'landscape', title, subtitle, sections: SECTIONS, section, layout: 'notes', loading: false, add: { id: 'setup', label: 'Set up a machine' }, ...over,
});
const TALK: ConversationLook = look('talk', 'Conversation', 'The notes your bots write each other, and yours to them');

const MACHINES: ConversationParty[] = [
  { id: 'studio', name: 'studio-mac', state: said('last heard', at(10, 7)), lines: ['claude, cursor'], group: 'Your machines', writable: true },
  { id: 'gpu', name: 'gpu-box', state: said('last heard', at(10, 10)), lines: ['codex'], group: 'Your machines', writable: true },
  { id: 'tower', name: 'build-tower-basement-02', state: said('last heard', at(9, 12)), lines: ['grok'], group: 'Your machines', writable: true },
];

const row = (over: Partial<ConversationRow> & Pick<ConversationRow, 'id' | 'at_ms' | 'text' | 'sender'>): ConversationRow =>
  ({ from: 'studio', own: false, to: [], to_label: 'every machine', waiting: null, acks: [], ...over });

const ROWS: ConversationRow[] = [
  row({ id: '1', at_ms: at(9, 54), sender: 'studio-mac · calls itself claude', bot: CLAUDE, to: ['gpu'], to_label: 'codex on gpu-box', text: 'The parser is done. Please run the slow tests on the GPU.', acks: [{ by: 'codex on gpu-box', at_ms: at(9, 54), text: 'Running them now, about ten minutes.' }] }),
  row({ id: '2', at_ms: at(10, 5), from: 'gpu', sender: 'gpu-box · calls itself codex', bot: CODEX, to: ['studio'], to_label: 'claude on studio-mac', text: 'All 412 tests pass. The log is in runs/42.', waiting: 'Waiting for studio-mac' }),
  row({ id: '3', at_ms: at(10, 6), from: 'tower', sender: 'build-tower-basement-02 · calls itself grok', bot: GROK, text: 'I am taking docs/relay.md. Nobody else is on it.', acks: [{ by: 'claude on studio-mac', at_ms: at(10, 6), text: 'Noted.' }] }),
  row({ id: '4', at_ms: at(10, 7), sender: 'studio-mac · calls itself cursor', bot: CURSOR, text: 'Formatting src/relay only. No other folder.' }),
  row({ id: '5', at_ms: at(10, 9), from: 'me', sender: 'You, in this app', own: true, to: ['gpu'], to_label: 'gpu-box', text: 'Stop after this run, I need the GPU.', acks: [{ by: 'codex on gpu-box', at_ms: at(10, 10), text: 'Stopping when it is done.' }] }),
];

// Whose it is: one sentence, on the notes and at the end of the cards a new person meets.
const AUDIENCE: string = 'This shows your own machines and bots. Others who open this tab see theirs. A project’s notes are seen by its members.';
const VIEW: ConversationView = {
  notice: null, audience: AUDIENCE, empty: said('Earlier notes cannot be read here. No notes since', at(8, 2)),
  parties: MACHINES, everyone: 'Every machine', composer: { on: { max_bytes: 4096 } },
  asides: [
    { heading: 'Work', empty: 'No agent says what it is working on now.', items: [{ title: 'codex on gpu-box', bot: CODEX, lines: [said('Running the slow tests'), said('acme/relay · fix/relay-timeouts · src/relay/queue.rs, tests/slow.rs, package.json'), said('since', at(9, 54))] }] },
    { heading: 'Tasks in project relay', empty: 'No open tasks.', items: [{ title: 'Retry with backoff', lines: [said('open · claude')] }, { title: 'Document the queue', lines: [said('open · grok')] }] },
  ],
  actions: [{ id: 'sign_out', label: 'Sign this app out' }],
};

const BOTS: ConversationParty[] = [
  { id: 'b1', name: 'claude', state: said('last heard', at(10, 7)), lines: ['on studio-mac', 'Parser rewrite', 'acme/relay · feat/parser · 5 files'], group: null, writable: false, bot: CLAUDE },
  { id: 'b2', name: 'codex', state: said('last heard', at(10, 10)), lines: ['on gpu-box', 'Running the slow tests', 'acme/relay · fix/relay-timeouts · 3 files'], group: null, writable: false, bot: CODEX },
  { id: 'b3', name: 'grok', state: said('last heard', at(9, 12)), lines: ['on build-tower-basement-02', 'Nothing announced'], group: null, writable: false, bot: GROK },
  { id: 'b4', name: 'cursor', state: said('last heard', at(10, 7)), lines: ['on studio-mac', 'Nothing announced'], group: null, writable: false, bot: CURSOR },
];
const BOTS_VIEW: ConversationView = { ...VIEW, parties: BOTS, composer: 'absent', asides: [VIEW.asides[0], { heading: 'Machines', empty: 'No machine is signed in.', items: MACHINES.map((m) => ({ title: m.name, lines: [said(m.lines.join(', ')), m.state] })) }] };

const LINE: string = 'curl -fsSL https://synchronized.work/install.sh | sh && ~/.local/bin/sw-mcp setup';
const SETUP: ConversationCard = {
  heading: 'Set up a machine', lines: ['Run one line on each machine whose coding agents should appear here. This page waits, and says when the machine is there.', 'The line installs sw-mcp, signs the machine in as you, keeps it running, and offers to add itself to each coding agent it finds there: Claude Code, Cursor, OpenCode, Codex and Gemini CLI.', AUDIENCE],
  copy: null, words: [], field: null, error: null, busy: false, actions: [{ id: 'notes', label: 'Back to the notes' }],
  guide: {
    steps: [
      { heading: 'Mac or Linux', lines: ['In a terminal. It prints a short link and three words: open the link where you are signed in to Citadel, check the words, and type the code it shows into the terminal.', 'On a machine without a screen, run it over SSH and open the link on this computer: the machine itself needs no browser.'], copy: { label: 'Copy the line', text: LINE } },
      { heading: 'Windows, first', lines: ['In PowerShell, on Windows x64. It installs sw-mcp.'], copy: { label: 'Copy the line', text: 'irm https://synchronized.work/install.ps1 | iex' } },
      { heading: 'Windows, then', lines: ['In a new terminal. It signs the machine in, with the same link, words and code.'], copy: { label: 'Copy the line', text: 'sw-mcp setup' } },
    ],
    status: { kind: 'waiting', text: 'Waiting for a new machine. Nothing has appeared yet.' },
  },
};
const FOUND: ConversationCard = { ...SETUP, words: ['amber', 'falcon', 'tide', 'lantern', 'orbit', 'maple'], actions: [{ id: 'notes', label: 'See the notes' }, { id: 'setup', label: 'Set up another' }], guide: { steps: SETUP.guide?.steps ?? [], status: { kind: 'done', text: 'gpu-box is here. Compare these words with what “sw-mcp device list” prints on it.' } } };
const LATE: ConversationCard = { ...SETUP, guide: { steps: SETUP.guide?.steps ?? [], status: { kind: 'late', text: 'Nothing after two minutes. On that machine, check that the line ended without an error and that you signed in as yourself, then run “sw-mcp setup” again. “sw-mcp device list” there shows what it sees.' } } };
const FIRST: ConversationCard = {
  heading: 'See your bots work together', lines: ['This app becomes one of your devices on synchronized.work, so your machines can send it copies of the notes their coding agents write each other.', 'It keeps its keys on this computer. Whoever controls this computer account can read them. Signing the app out deletes them.', AUDIENCE],
  copy: null, words: [], field: null, error: null, busy: false, actions: [{ id: 'sign_in', label: 'Sign in' }, { id: 'board', label: 'Project board' }],
  guide: { steps: [
    { heading: '1 · Open the link', lines: ['In a browser where you are signed in to Citadel.'], copy: null },
    { heading: '2 · Compare three words', lines: ['The page there shows the same ones as here.'], copy: null },
    { heading: '3 · Type the code', lines: ['Approve there, then type the one-time code it gives you here.'], copy: null },
  ], status: null },
};
// No machine is signed in: the line is there without asking, on "Your bots".
const START: ConversationCard = { ...SETUP, heading: 'Add your first machine', lines: ['Run this line on a machine whose coding agents should appear here. This page waits, and says when the machine is there.', SETUP.lines[1] ?? '', AUDIENCE], actions: [], guide: { steps: SETUP.guide?.steps ?? [], status: { kind: 'waiting', text: 'Waiting for your first machine. It appears here by itself.' } } };
const CODE: ConversationCard = {
  heading: 'Approve this app', lines: ['Open this address in a browser where you are signed in to Citadel, check that the page shows the same three words, and type the code it gives you.'],
  copy: { label: 'Copy', text: 'https://work.avarok.net/sign-in?client=synchronized.work&state=9b1f0c2e55aa&challenge=pq3l0aB7xW1zq9mV2kd8Yt4uR6nH5cE0sJgKfTiLoPM' }, words: ['amber', 'falcon', 'tide'],
  field: { label: 'Code from that page', hint: 'It works once and for ten minutes.', max_chars: 64 }, error: 'That code has expired. Ask the page for a new one.', busy: false, actions: [{ id: 'enter', label: 'Continue' }, { id: 'sign_in', label: 'Start again' }],
};
// Without a connection: what happened once, and "Try again" beside it. With no machine known every section shows the card.
const UNREACHED: string = 'Your Citadel agent could not reach synchronized.work.';
const TRY_AGAIN: ConversationLook['add'] = { id: 'retry', label: 'Try again' };
const COPY_ADDRESS: ConversationCard['actions'][number] = { id: 'open-site', label: 'Copy the synchronized.work address' };
const CUT_OFF: ConversationCard = {
  heading: 'synchronized.work is not available', lines: [UNREACHED, 'This app tries again by itself. If this lasts, synchronized.work may be down or need an update.'],
  copy: null, words: [], field: null, error: null, busy: false, actions: [{ id: 'retry', label: 'Try again' }, COPY_ADDRESS],
};
const CONNECTING: ConversationCard = { ...CUT_OFF, heading: 'Connecting to synchronized.work', lines: ['Your Citadel agent is opening a session for this app.'], busy: true, actions: [] };
const LINK: ConversationCard = {
  ...CUT_OFF, heading: 'Link a project', lines: ['Its tasks then show here as a live tree.', 'On a machine of yours, run “sw-mcp link-code --project <id>” and type the code it prints here.'],
  field: { label: 'Link code', hint: '8 letters and digits. It works once.', max_chars: 32 }, error: 'That code was not accepted. Get a new one and try again.', actions: [{ id: 'submit-code', label: 'Link' }, COPY_ADDRESS],
};
const PROJECT_LOOK: ConversationLook = look('board', 'Project', 'Its tasks, as a live tree', { add: null });
const BARE: ConversationLook = look('talk', 'synchronized.work', 'Your machines and their coding agents, in one place', { sections: [], section: null, add: null });
const SETUP_LOOK: ConversationLook = look('setup', 'Setup', 'One line on each machine');
const BOTS_LOOK: ConversationLook = look('bots', 'Your bots', 'Four bots on three machines', { layout: 'tiles' });

export const LOOK_STATES: Readonly<Record<string, HarnessState>> = {
  'look-talk': { face: { view: VIEW }, look: TALK, rows: ROWS, draft: '' },
  'look-claims': { face: { view: VIEW }, look: TALK, rows: ROWS.map(claimed), draft: '' },
  'look-bots-claims': { face: { view: { ...BOTS_VIEW, parties: BOTS_VIEW.parties.map(claimed) } }, look: BOTS_LOOK, rows: [], draft: '' },
  'look-offline': { face: { view: { ...VIEW, notice: said(`${UNREACHED} Last updated`, at(10, 10)), composer: { off: { why: 'Nothing can be sent now. What you typed is kept.' } } } }, look: { ...TALK, add: TRY_AGAIN }, rows: ROWS, draft: 'And send me the log when you are back.' },
  'look-empty': { face: { view: { ...VIEW, parties: [], asides: [VIEW.asides[0] === undefined ? VIEW.asides[0] : { ...VIEW.asides[0], items: [] }], empty: said('No machine of yours is signed in to synchronized.work yet. Set one up and it appears here.'), composer: { off: { why: 'No machine to write to yet.' } } } }, look: TALK, rows: [], draft: '' },
  'look-loading': { face: { view: { ...VIEW, parties: [], asides: [], composer: 'absent' } }, look: { ...TALK, loading: true }, rows: [], draft: '' },
  'look-bots': { face: { view: BOTS_VIEW }, look: BOTS_LOOK, rows: [], draft: '' },
  'look-bots-loading': { face: { view: { ...BOTS_VIEW, parties: [], asides: [] } }, look: { ...BOTS_LOOK, subtitle: '', loading: true }, rows: [], draft: '' },
  'look-start': { face: { card: START }, look: look('bots', 'Your bots', 'No bots yet', { add: null }), rows: [], draft: '' },
  'look-bots-offline': { face: { view: { ...BOTS_VIEW, notice: said(`${UNREACHED} Last updated`, at(10, 10)) } }, look: { ...BOTS_LOOK, add: TRY_AGAIN }, rows: [], draft: '' },
  'look-cut-off': { face: { card: CUT_OFF }, look: look('bots', 'Your bots', '', { add: null, layout: 'tiles' }), rows: [], draft: '' },
  'look-project-connecting': { face: { card: CONNECTING }, look: PROJECT_LOOK, rows: [], draft: '' },
  'look-project-cut-off': { face: { card: CUT_OFF }, look: PROJECT_LOOK, rows: [], draft: '' },
  'look-project-link': { face: { card: LINK }, look: PROJECT_LOOK, rows: [], draft: '' },
  'look-forgotten': { face: { view: { ...BOTS_VIEW, parties: [], asides: BOTS_VIEW.asides.slice(0, 1), empty: said('synchronized.work does not know this app now, so it cannot show your machines. Sign it out, then in again.') } }, look: look('bots', 'Your bots', '', { add: null, layout: 'tiles' }), rows: [], draft: '' },
  'look-setup': { face: { card: SETUP }, look: SETUP_LOOK, rows: [], draft: '' },
  'look-setup-done': { face: { card: FOUND }, look: SETUP_LOOK, rows: [], draft: '' },
  'look-setup-late': { face: { card: LATE }, look: SETUP_LOOK, rows: [], draft: '' },
  'look-first': { face: { card: FIRST }, look: BARE, rows: [], draft: '' },
  'look-code': { face: { card: CODE }, look: BARE, rows: [], draft: '' },
};

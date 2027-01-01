import { describe, expect, it } from 'vitest';
import type { VpnOfferedServer, VpnServerChoice, VpnView } from 'citadel-internal-service-wasm-client';
import type { StateLine } from '../state';
import { oneClick, trayLine } from '../tray';
import { FRANKFURT, LISBON, MIRA, offView, UNCHOSEN } from './vpn-view-fixtures';

const MIRAS: VpnServerChoice = { Person: { cid: MIRA.cid } };
const LISBONS: VpnServerChoice = { WorkspaceServer: { cid: LISBON.cid } };
const ASKS_FIRST: VpnOfferedServer = { ...MIRA, cid: 9_004n, agreed: false };

describe('one press on the desktop\'s VPN switch', () => {
  it.each<[string, Partial<VpnView>, VpnServerChoice]>([
    ['an account that never chose gets its workspace\'s own', {}, 'Automatic'],
    ['the server used last is kept', { settings: { ...UNCHOSEN, server: LISBONS } }, LISBONS],
    ['one no longer offered gives way', { settings: { ...UNCHOSEN, server: LISBONS }, offered: [FRANKFURT, MIRA] }, 'Automatic'],
    ['no server of the workspace: a person agreed to', { offered: [ASKS_FIRST, MIRA] }, MIRAS],
    ['a server added since is not picked', { offered: [{ ...FRANKFURT, new_since_agreed: true }, MIRA] }, MIRAS],
    ['a person agreed to comes before a workspace not agreed to', { workspace_agreed: false }, MIRAS],
    ['where each needs a question, the workspace\'s own is asked about', { workspace_agreed: false, offered: [FRANKFURT, ASKS_FIRST] }, 'Automatic'],
    ['nothing offered: the setting stays, and the agent says why', { offered: [] }, 'Automatic'],
  ])('%s', (_name: string, over: Partial<VpnView>, server: VpnServerChoice): void => {
    const view: VpnView = offView(over);
    expect(oneClick(view, 'Tidewater')).toEqual({ ...view.settings, enabled: true, server });
  });
});

describe('what the switch says', () => {
  it('shows a word only for what the switch itself cannot say, and never a ticking figure', () => {
    const line = (pill: string, sentence: string | null): StateLine => ({ pill, tone: 'warn', sentence, actions: [] });
    expect(trayLine(line('Off', null), null)).toMatchObject({ word: null, says: 'Off' });
    expect(trayLine(line('Connected', 'Through Frankfurt.'), null)).toMatchObject({ word: null, says: 'Connected. Through Frankfurt.' });
    expect(trayLine(line('Paused 4:59', 'Your traffic goes outside.'), null)).toMatchObject({ word: 'Paused', says: 'Paused. Your traffic goes outside.' });
    expect(trayLine(line('Off', null), 'No server is offered.')).toMatchObject({ word: null, says: 'Off. No server is offered.' });
  });
});

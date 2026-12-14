/** The words of "Allow access to Citadel Agent", in the card (AllowAccessBlock) and the pill (AllowAccessPill). */
import { AGENT_PILL_COPY } from '@/lib/connection-states/agent-pill';

export const ALLOW_ACCESS_COPY = {
  action: AGENT_PILL_COPY.prompt,
  next: 'Chrome will ask you next. Choose Allow so this page can reach the agent on this computer.',
  nextShort: 'Chrome will ask next',
  waiting: 'Waiting for Chrome…',
  waitingHelp: 'Choose Allow in Chrome’s box next to the address bar.',
  granted: 'Access allowed',
  grantedHelp: 'Connecting to Citadel Agent…',
  denied: 'Chrome blocked Citadel Agent',
  deniedHelp: 'Click the icon left of the address, open Site settings, set Local network access to Allow, then reload.',
  reload: 'Reload',
} as const;

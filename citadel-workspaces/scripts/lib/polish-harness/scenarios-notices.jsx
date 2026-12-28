/**
 * What waits for the person's answer above a conversation, in the real app shell: the notifications
 * question in each form it takes, and invitations to groups. Nothing is replaced; what the browser
 * and the agent would say is set before the first render. The browser's own prompt is the one
 * stand-in (no engine shows a real one here), and `window.__asked` records whether the click that
 * asked was still the person's when it did.
 */
import { agentMode } from '@/lib/mobile-onboarding/agent-mode';
import { phoneStep, termsStep } from '@/lib/first-run-steps';
import { askRecord } from '@/lib/notification-ask/answer-store';
import { NOT_ASKED } from '@/lib/notification-ask/ask-record';
import { heldForTheOs } from '@/lib/notification-service/os-permission';
import { addPendingInvite } from '@/lib/group-conversations/group-invites';
import { INVITE_NOT_CONFIRMED } from '@/lib/group-conversations/respond-to-invite';
import { setInviteAnswer } from '@/lib/group-conversations/invite-answers';
import { bindInviteNotices } from '@/lib/group-conversations/invite-notice';
import { connectionManager } from '@/lib/connection';
import { Toaster } from '@/components/ui/sonner';
import { OfflineBanner } from '@/components/pwa/OfflineBanner';
import { instanceManager } from '@/lib/multi-instance/instance-manager';
import { browserSessionStorage, reloadPage, restoreHandedOffDrafts } from '@/lib/chat/draft-handoff';
import { offerDeployNotice } from '@/lib/pwa/deploy-notice';
import { NO_RETRIES, retryProgress } from '@/lib/reconnect/retry-progress';
import { InApp, DmWithAda } from './scenarios-mobile-app.jsx';

const DAY = 24 * 60 * 60 * 1000;
const person = (n, username) => ({ cid: BigInt(n), username });
const CREW = [person(11, 'ada'), person(12, 'grace'), person(13, 'katherine'), person(14, 'dorothy'), person(15, 'annie'), person(16, 'margaret'), person(17, 'radia')];
const invite = (n, groupName, inviterUsername, members) => ({ groupId: `11:${n}`, groupName, inviterId: '11', inviterUsername, members });

/** The browser's answer to the question, and whether this is an installed app. `null` is an iPhone tab: no API at all. */
function browser(permission, installed) {
  window.__asked = [];
  /** The page's Notification API, which the scenario replaces, or removes as an iPhone tab has none. */
  const page = /** @type {{ Notification?: { permission: NotificationPermission, requestPermission: () => Promise<NotificationPermission> } }} */ (/** @type {unknown} */ (window));
  if (permission === null) { delete page.Notification; return; }
  const prompt = class {
    /** @type {NotificationPermission} */
    static permission = permission;
    static requestPermission = async () => {
      window.__asked.push(navigator.userActivation?.isActive ?? true);
      prompt.permission = window.__promptAnswer ?? 'granted';
      return prompt.permission;
    };
  };
  page.Notification = prompt;
  if (installed) Object.defineProperty(navigator, 'standalone', { value: true, configurable: true });
}

/** Set once, before the first render: a re-render must not undo an answer. */
let prepared = false;
function Workspace({ prepare }) {
  if (!prepared) {
    prepared = true;
    agentMode.set('worker');
    phoneStep.set('clear');
    // The real gate asks an agent that is not here; its "clear" is said for it.
    termsStep.set('clear');
    prepare();
  }
  // `open=page`: a page with no chat on it, where a phone may ask the notifications question.
  const chat = new URLSearchParams(location.search).get('open') !== 'page';
  return <><OfflineBanner /><InApp>{chat ? <DmWithAda /> : <h1 data-testid="plain-page" className="p-4 text-xl">Home</h1>}</InApp></>;
}

/**
 * @param {NotificationPermission | null} permission
 * @param {{ installed?: boolean, record?: import('@/lib/notification-ask/ask-record').AskRecord, held?: boolean }} [options]
 */
const ask = (permission, { installed = true, record = NOT_ASKED, held = false } = {}) => () => {
  browser(permission, installed);
  // `stored` reads the answer from the browser, as another window of it does.
  if (!new URLSearchParams(location.search).has('stored')) askRecord.set(record);
  heldForTheOs.set(held);
};
const invitations = (list, then = () => {}) => () => {
  browser('granted', true);
  bindInviteNotices();
  for (const i of list) addPendingInvite(i);
  then();
};
/** Everything that can stand above the page, at once: an update, the server link being retried, an invitation and the question. */
const everything = () => {
  invitations([DESIGN])();
  ask('default')();
  offerDeployNotice({ reason: 'stale', accept: () => {} });
  if (new URLSearchParams(location.search).has('retrying')) retryProgress.set({ ...NO_RETRIES, ServerLink: { target: 'ServerLink', attempt: 5, nextAt: Date.now() + 16_000 } });
};
/** A newer build is out and Reload is the app's own reload; the chat has no agent, so nothing sent in it goes. */
const update = () => {
  browser('granted', true);
  instanceManager.setCid(1n);
  // As main.tsx does before anything is drawn.
  restoreHandedOffDrafts(browserSessionStorage());
  offerDeployNotice({ reason: 'stale', accept: reloadPage });
};
/** The same, with the workspace server of the account known, as it is once signed in: what is typed is kept on the device. */
const keptUpdate = () => {
  // Its security settings are not read here.
  const session = /** @type {import('@/types/session-types').StoredSession} */ (/** @type {unknown} */ ({ cid: 1n, username: 'me', serverAddress: 'home.example.com' }));
  connectionManager.getStoredSessionsArray = () => [session];
  connectionManager.getTabSelectedSession = async () => session;
  update();
};
const DESIGN = invite(1, 'Design review', 'ada', CREW.slice(0, 2));
const LONG = invite(2, 'Quarterly infrastructure planning, migrations and everything that did not fit in last week’s meeting', 'a-very-long-username-indeed-2026', CREW);

export const NOTICE_SCENARIOS = {
  'notices-none': () => <Workspace prepare={ask('granted')} />,
  'notices-ask': () => <Workspace prepare={ask('default')} />,
  'notices-reminder': () => <Workspace prepare={ask('default', { record: { state: 'later', at: Date.now() - 4 * DAY }, held: true })} />,
  'notices-blocked': () => <Workspace prepare={ask('denied')} />,
  'notices-iphone-tab': () => <Workspace prepare={ask(null, { installed: false })} />,
  'notices-invite': () => <Workspace prepare={invitations([DESIGN])} />,
  'notices-invite-unnamed': () => <Workspace prepare={invitations([invite(1, '', 'ada', undefined)])} />,
  'notices-invite-joining': () => <Workspace prepare={invitations([DESIGN], () => setInviteAnswer('11:1', { state: 'answering', answer: 'join' }))} />,
  'notices-invite-failed': () => <Workspace prepare={invitations([DESIGN], () => setInviteAnswer('11:1', { state: 'failed', answer: 'join', message: INVITE_NOT_CONFIRMED.join }))} />,
  'notices-invites': () => <Workspace prepare={invitations([DESIGN, invite(3, 'Launch', 'grace', CREW.slice(1, 4)), invite(4, '', 'katherine', undefined), invite(5, 'On call', 'dorothy', CREW.slice(3)), LONG])} />,
  'notices-everything': () => <Workspace prepare={everything} />,
  'notices-update': () => <Workspace prepare={update} />,
  'notices-kept': () => <><Workspace prepare={keptUpdate} /><Toaster /></>,
  'notices-both': () => <Workspace prepare={() => { invitations([DESIGN])(); ask('default')(); }} />,
};

/**
 * "Sign in with Citadel" in the harness: the consent dialog as the page opens it (a short name, and the widest
 * the allowlist allows), the code, the whole page over the flow's in-memory ports in each of its states, and the
 * password asked for before a change to how the account signs in.
 */
import { MemoryRouter } from 'react-router-dom';
import { ConfirmDialogProvider } from '@/components/shared/confirm-dialog';
import { TooltipProvider } from '@/components/ui/tooltip';
import { SignInPage } from '@/pages/SignIn';
import NotFound from '@/pages/NotFound';
import { ALLOWLIST, BEGUN, LINK, LOCKED, NO_IDENTITY, SIGNED, fakePorts } from '@/lib/sign-in-with-citadel/__tests__/fake-ports';
import { CodeScreen } from '@/components/sign-in-with-citadel/CodeScreen';
import { StepUpDialog } from '@/components/sign-in/StepUpDialog';
import { ConsentDialog } from '@/components/sign-in-with-citadel/ConsentDialog';

const NOOP = () => {};

function Consent({ displayName, clientId, error, machine }) {
  return (
    <ConsentDialog displayName={displayName} clientId={clientId} device="Chrome on macOS" machine={machine} words={['argue', 'occur', 'napkin']}
      idFp="3forj6ftckvpoy2r" busy={false} error={error} onApprove={NOOP} onCancel={NOOP} />
  );
}

function Page({ at, element }) {
  return <MemoryRouter initialEntries={[at]}><ConfirmDialogProvider><TooltipProvider>{element}</TooltipProvider></ConfirmDialogProvider></MemoryRouter>;
}
const SHORT_LINK = `/s#${LINK.challenge}.build-box`;
const LONG_LINK = `/sign-in?${new URLSearchParams(LINK)}`;
const NEVER = new Promise(() => {});
/** What the issuer answers a terminal's short link with (short-link.ts: the client is `sw-mcp`, the state is derived). */
const TERMINAL = {
  begin: { ok: true, value: { ...BEGUN, aud: 'sw-mcp', display_name: ALLOWLIST.clients['sw-mcp'].display_name } },
  prove: { ok: true, value: { v: 1, code: 'K7QM-2XRA', return: ALLOWLIST.clients['sw-mcp'].returns[0], state: LINK.challenge.slice(0, 22) } },
};
/** The page over `script`; `edit` replaces a port that must not answer. */
function signInPage(at, script, edit = (ports) => ports) {
  const ports = edit(fakePorts(script).ports);
  const given = () => ports;
  return () => <Page at={at} element={<SignInPage ports={given} />} />;
}

/** The whole page, in each state it can stand in. The code is reached as a person reaches it: Approve, with a password. */
const SIGN_IN_PAGES = {
  'sign-in-page-consent': signInPage(SHORT_LINK, { ...TERMINAL, status: LOCKED, sign: [SIGNED] }),
  'sign-in-page-loading': signInPage(SHORT_LINK, {}, (ports) => ({ ...ports, issuer: { ...ports.issuer, allowlist: () => NEVER } })),
  'sign-in-page-no-agent': signInPage(SHORT_LINK, { status: null }),
  'sign-in-page-create': signInPage(SHORT_LINK, { status: NO_IDENTITY }),
  'sign-in-page-refused': signInPage('/s#not-a-link', {}),
  'sign-in-page-failed': signInPage(LONG_LINK, { prove: { ok: false, code: 'attempt_expired' } }),
  'not-found-page': () => <Page at="/nowhere" element={<NotFound />} />,
};

export const SIGN_IN_SCENARIOS = {
  ...SIGN_IN_PAGES,
  'step-up': () => <StepUpDialog open username="margaret.hamilton.apollo" keyAvailable onConfirm={NOOP} onCancel={NOOP} />,
  'sign-in-consent': () => <Consent displayName="synchronized.work" clientId="synchronized.work" error={null} machine={null} />,
  // 64 characters, the schema's display_name maximum, and a 64-character client id with no break in it.
  'sign-in-consent-widest': () => (
    <Consent displayName={'A'.repeat(20) + ' extraordinarily-long-application-name-x' + 'Z'.repeat(4)}
      clientId={'client-' + 'x'.repeat(56) + 'z'} error="wrong_password" machine={'m'.repeat(64)} />
  ),
  'sign-in-code': () => <CodeScreen code="K7QM-2XRA" words={['argue', 'occur', 'napkin']} machine="build-box" />,
  // The longest machine name a link can carry, with no break in it, and the widest code.
  'sign-in-code-widest': () => <CodeScreen code="WWWW-WWWW" words={['umbrella', 'announce', 'transfer']} machine={'m'.repeat(64)} />,
};

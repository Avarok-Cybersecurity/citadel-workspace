/**
 * The "Sign in with Citadel" consent dialog, as the page opens it: a short name, and the widest the
 * allowlist allows; and the password asked for before a change to how the account signs in.
 */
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

export const SIGN_IN_SCENARIOS = {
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

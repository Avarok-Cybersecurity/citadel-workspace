/**
 * A lost claim code: the page that shows it, that page once it is put away, and the claim dialog, in
 * the browser that created the workspace (`-here`) and in any other (`-elsewhere`). Input only: the
 * grant is put where the app keeps it, and the control plane answers in the page.
 */
import { useEffect, useState } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { CreateWorkspaceLayout } from '@/components/create-workspace/CreateWorkspaceLayout';
import { ClaimStep } from '@/components/create-workspace/ClaimStep';
import { WorkspaceInitializationModal } from '@/components/WorkspaceInitializationModal';
import { forgetGrant, rememberGrant } from '@/lib/onboarding/claim-reissue';
import { browserSealedSecrets } from '@/lib/sealed-secret';
import { pageTenantDomain } from '@/lib/deployment/page-meta';

const hostOf = () => `tidewater.${pageTenantDomain()}`;
const inADay = () => Math.floor(Date.now() / 1000) + 86000;
const answer = () => ({ claim_code: '9f3c1b7a'.repeat(8), workspace_host: hostOf(), reissue_until: inADay() });
const api = { reissueClaimCode: async () => ({ claimCode: answer().claim_code, reissueUntil: answer().reissue_until }) };

/** Renders once this browser holds the grant, or holds none. */
function Granted({ here, children }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const kept = here
      ? rememberGrant(browserSealedSecrets, hostOf(), { slug: 'tidewater', secret: 'a'.repeat(64), until: inADay() })
      : forgetGrant(browserSealedSecrets, hostOf());
    void kept.then(() => setReady(true));
  }, [here]);
  return ready ? children : null;
}

const Claim = ({ here, code }) => (
  <MemoryRouter>
    <Granted here={here}>
      <CreateWorkspaceLayout stepNumber={undefined} stepLabels={[]}>
        <ClaimStep api={api} workspaceHost={hostOf()} claimCode={code} onOpenWorkspace={() => {}} />
      </CreateWorkspaceLayout>
    </Granted>
  </MemoryRouter>
);

/** `refuse`: the control plane's error code for a new code. `server`: a workspace this site does not host. */
function Dialog({ here, refuse = '', server = `wss://${hostOf()}/` }) {
  useState(() => {
    document.querySelector('meta[name="citadel-control-plane"]')?.remove();
    document.head.append(Object.assign(document.createElement('meta'), { name: 'citadel-control-plane', content: '/api' }));
    const real = window.fetch;
    window.fetch = (url, init) => (String(url).endsWith('/claim-code') ? Promise.resolve(refuse === '' ? Response.json(answer()) : Response.json({ error: refuse }, { status: 409 })) : real(url, init));
  });
  return (
    <MemoryRouter>
      <Granted here={here}>
        <WorkspaceInitializationModal isOpen onClose={() => {}} onSuccess={() => {}} workspaceName="Tidewater Labs" workspaceId="workspace-root" serverAddress={server} username="mara" fullName="Mara Lindqvist" />
      </Granted>
    </MemoryRouter>
  );
}

export const CLAIM_CODE_SCENARIOS = {
  'claim-code-shown': () => <Claim here code={'0123abcd'.repeat(8)} />,
  'claim-code-lost-here': () => <Claim here code={undefined} />,
  'claim-code-lost-elsewhere': () => <Claim here={false} code={undefined} />,
  'claim-dialog-lost-here': () => <Dialog here />,
  'claim-dialog-lost-elsewhere': () => <Dialog here={false} />,
  'claim-dialog-refused-once': () => <Dialog here refuse="try-later" />,
  'claim-dialog-refused-for-good': () => <Dialog here refuse="already-claimed" />,
  'claim-dialog-own-server': () => <Dialog here={false} server="workspace.tidewater.example:12349" />,
};

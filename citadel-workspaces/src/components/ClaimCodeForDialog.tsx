import { useEffect, useState, type JSX } from 'react';
import { ClaimCodeReissue } from '@/components/create-workspace/ClaimCodeReissue';
import { ClaimCodeValue } from '@/components/create-workspace/ClaimCodeValue';
import { hostedWorkspaceSlug } from '@/lib/onboarding/billing-portal';
import { recordIssuedClaim } from '@/lib/onboarding/claim-handoff';
import { createControlPlane, type ControlPlane } from '@/lib/onboarding/control-plane-client';
import { readControlPlaneBase } from '@/lib/onboarding/control-plane-config';
import { holdOneTimeSecret } from '@/lib/onboarding/one-time-secret-on-screen';

function NewCode({ claimCode }: { readonly claimCode: string }): JSX.Element {
  // On screen and not yet used: leaving would lose it, as on the page that shows the first one.
  useEffect((): (() => void) => holdOneTimeSecret(), []);
  return (
    <div className="space-y-2" data-testid="claim-reissued">
      <p className="text-sm text-foreground">
        Your new claim code, filled in above. Store it in your password manager now: it is shown only once, and the old one no longer works.
      </p>
      <ClaimCodeValue claimCode={claimCode} />
    </div>
  );
}

export interface ClaimCodeForDialogProps {
  readonly serverAddress: string | undefined;
  /** The new code, to put in the field. */
  readonly onIssued: (claimCode: string) => void;
}

/** Under the claim-code field: a way to a new code, for a workspace this deployment hosts. Nothing for any other server. */
export function ClaimCodeForDialog({ serverAddress, onIssued }: ClaimCodeForDialogProps): JSX.Element | null {
  const [issued, setIssued] = useState<string | undefined>(undefined);
  const [api] = useState<ControlPlane | undefined>(() => {
    const base: string | undefined = readControlPlaneBase(document);
    return base === undefined ? undefined : createControlPlane((input: string, init?: RequestInit): Promise<Response> => fetch(input, init), base);
  });
  if (issued !== undefined) return <NewCode claimCode={issued} />;
  if (api === undefined || serverAddress === undefined || hostedWorkspaceSlug(serverAddress) === undefined) return null;
  return (
    <ClaimCodeReissue
      api={api}
      workspaceHost={serverAddress}
      onIssued={(code: string) => {
        recordIssuedClaim(serverAddress, code);
        setIssued(code);
        onIssued(code);
      }}
    />
  );
}

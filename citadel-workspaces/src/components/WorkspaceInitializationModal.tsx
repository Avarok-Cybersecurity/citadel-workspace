import { Trace } from '@/components/loading/Trace';
import { PasswordAccountField } from '@/components/ui/password-account-field';
import { STEP_DIALOG_BODY, STEP_DIALOG_CARD, STEP_DIALOG_FORM, STEP_DIALOG_OVERLAY } from "@/components/ui/step-dialog-layout";
import { useDialogOverlay } from '@/hooks/use-dialog-overlay';
import React, { useState } from "react";
import { WorkspaceInitializationDetails } from './WorkspaceInitializationDetails';
import { hostedWorkspaceSlug } from '@/lib/onboarding/billing-portal';
import { WorkspaceInitializationGuidance } from './WorkspaceInitializationGuidance';
import { WorkspaceMasterPasswordField } from './WorkspaceMasterPasswordField';
import { ClaimCodeForDialog } from './ClaimCodeForDialog';
import { Button } from "@/components/ui/button";
import { FOOTER_LAYOUT } from "@/components/ui/footer-layout";
import { cn } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Shield, AlertCircle } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import WorkspaceService from "@/lib/workspace-service";
import type { WorkspaceProtocolPayload, WorkspaceProtocolRequest } from 'citadel-workspace-client-ts';
import { getUserFriendlyErrorMessage, getErrorTitle } from "@/lib/error-messages";
import { isWrongMasterPassword, WRONG_CLAIM_CODE } from "@/lib/workspace-master-password-error";
import { describeError } from "@/lib/describe-error";
import { workspaceEvents } from "@/lib/workspace-events";
import { runAsyncSetup } from '@/lib/utils/async-utils';
import { debugLog } from '@/lib/debug-config';
import type { WorkspaceInitializationModalProps } from './workspace-init-types';
import { WORKSPACE_ROOT_ID } from '@/lib/workspace-constants';
import { forgetIssuedClaim } from '@/lib/onboarding/claim-handoff';
import { forgetGrant } from '@/lib/onboarding/claim-reissue';
import { browserSealedSecrets } from '@/lib/sealed-secret';
import { presentedClaimCode } from '@/lib/onboarding/claim-code';
import { useClaimCodePrefill } from '@/lib/onboarding/use-claim-code-prefill';

export const WorkspaceInitializationModal: React.FC<WorkspaceInitializationModalProps> = ({
    isOpen,
    onClose,
    onSuccess,
    workspaceName,
    workspaceId,
    serverAddress,
    username,
    fullName
}) => {
    const [masterPassword, setMasterPassword] = useState("");
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const { toast } = useToast();
    const prefilled: boolean = useClaimCodePrefill(isOpen, serverAddress, setMasterPassword);

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>): void => {
        setMasterPassword(e.target.value);
        setError(null);
    };

    const hosted: boolean = hostedWorkspaceSlug(serverAddress) !== undefined;

    const validateForm = (): boolean => {
        if (!masterPassword) {
            setError(`Enter the ${hosted ? 'claim code' : 'workspace master password'}, or choose Not now.`);
            return false;
        }
        return true;
    };

    const handleSubmit = async (e: React.FormEvent): Promise<void> => {
        e.preventDefault();

        if (!validateForm()) {
            return;
        }

        setIsSubmitting(true);
        setError(null);

        try {
            const metadata: { initialized: boolean; } = { initialized: true };
            const metadataBytes: Uint8Array<ArrayBuffer> = new TextEncoder().encode(JSON.stringify(metadata));

            const request: WorkspaceProtocolRequest = {
                UpdateWorkspace: {
                    workspace_id: null,
                    workspace_master_password: presentedClaimCode(masterPassword),
                    name: null,
                    description: null,
                    metadata: metadataBytes
                }
            };

            const payload: WorkspaceProtocolPayload = { Request: request };

            const responsePromise: Promise<void> = new Promise<void>((resolve, reject) => {
                let unsubscribeWorkspace: (() => void) | null = null;
                let unsubscribeError: (() => void) | null = null;
                let timeoutId: NodeJS.Timeout | null = null;

                const cleanup = (): void => {
                    if (unsubscribeWorkspace) unsubscribeWorkspace();
                    if (unsubscribeError) unsubscribeError();
                    if (timeoutId) clearTimeout(timeoutId);
                };

                runAsyncSetup(async () => {
                    unsubscribeWorkspace = await workspaceEvents.onWorkspaceEvent('workspace:loaded', () => {
                        cleanup();
                        resolve();
                    });
                });

                runAsyncSetup(async () => {
                    unsubscribeError = await workspaceEvents.onOperationEvent('operation:error', (error) => {
                        cleanup();
                        reject(new Error(error.message || 'Failed to initialize workspace'));
                    });
                });

                timeoutId = setTimeout(() => {
                    cleanup();
                    reject(new Error('Request timed out'));
                }, 10000);
            });

            await WorkspaceService.sendWorkspaceRequest(payload);
            await responsePromise;

            try {
                if (username) {
                    await WorkspaceService.getUserPermissions(username, WORKSPACE_ROOT_ID);
                    debugLog('WorkspaceInitializationModal', 'User permissions loaded after workspace initialization for:', username);
                } else {
                    debugLog('WorkspaceInitializationModal', 'No username available to load permissions');
                }
            } catch (permErr) {
                debugLog('WorkspaceInitializationModal', 'Failed to load user permissions after initialization:', permErr);
            }

            toast({
                title: "Workspace initialized",
                description: "You are now the workspace administrator.",
            });

            setMasterPassword("");
            forgetIssuedClaim();
            if (serverAddress !== undefined) {
                await forgetGrant(browserSealedSecrets, serverAddress)
                    .catch((e: unknown) => debugLog('WorkspaceInitializationModal', 'The re-issue grant could not be deleted:', e));
            }
            onSuccess();
        } catch (err: unknown) {
            debugLog('WorkspaceInitializationModal', 'Failed to initialize workspace:', err);
            const told: { readonly title: string; readonly description: string } = hosted && isWrongMasterPassword(describeError(err))
                ? WRONG_CLAIM_CODE
                : { title: getErrorTitle(err), description: getUserFriendlyErrorMessage(err) };
            setError(told.description);

            toast({
                ...told,
                variant: "destructive",
            });
        } finally {
            setIsSubmitting(false);
        }
    };

    // Above the early return: hooks must run in the same order every render.
    const { ref: dialogRef, dialogProps } = useDialogOverlay({
        label: 'Initialize workspace',
        enabled: isOpen,
    });

    if (!isOpen) return null;

    return (
        <div className={STEP_DIALOG_OVERLAY} ref={dialogRef} {...dialogProps}>
            <Card className={`${STEP_DIALOG_CARD} bg-card border-surface shadow-lg w-full max-w-md`}>
                <CardHeader>
                    <div className="flex items-center gap-2">
                        <Shield className="h-6 w-6 text-primary-accent" />
                        <div>
                            <CardTitle className="text-foreground text-xl">Initialize workspace</CardTitle>
                            <CardDescription className="text-foreground/80">
                                Claim it as its first administrator
                            </CardDescription>
                        </div>
                    </div>
                </CardHeader>

                <form onSubmit={handleSubmit} className={STEP_DIALOG_FORM}>
                    <PasswordAccountField account="Workspace master password" />
                    <CardContent className={`${STEP_DIALOG_BODY} space-y-4`}>
                        {/* Names the secret, says where an operator keeps
                            it, and says what happens to somebody who does not
                            have it. WorkspaceInitializationGuidance carries the
                            reasoning: for this dialog the copy IS the fix. */}
                        <WorkspaceInitializationGuidance hosted={hosted} />
                        <WorkspaceInitializationDetails
                            workspaceName={workspaceName}
                            workspaceId={workspaceId}
                            serverAddress={serverAddress}
                            username={username}
                            fullName={fullName}
                        />

                        <WorkspaceMasterPasswordField value={masterPassword} onChange={handleInputChange} disabled={isSubmitting} prefilled={prefilled} hosted={hosted} />

                        {error && (
                            <div data-testid="init-modal-error" role="alert" className="text-destructive-emphasis text-sm p-2 bg-destructive/10 rounded border border-destructive/20 flex items-center gap-2">
                                <AlertCircle className="h-4 w-4" />
                                {error}
                            </div>
                        )}

                        {!prefilled && (
                            <ClaimCodeForDialog
                                serverAddress={serverAddress}
                                onIssued={(code: string) => { setMasterPassword(code); setError(null); }}
                            />
                        )}
                    </CardContent>

                    <CardFooter data-dialog-footer="" className={cn(FOOTER_LAYOUT, 'items-stretch gap-2 sm:items-center sm:justify-between')}>
                        <Button
                            type="button"
                            variant="ghost"
                            onClick={onClose}
                            className="text-foreground hover:bg-primary-accent/20"
                            disabled={isSubmitting}
                            data-testid="init-modal-decline"
                        >
                            Not now
                        </Button>
                        <Button
                            type="submit"
                            data-testid="init-modal-submit"
                            className="bg-primary hover:bg-primary/90 text-primary-foreground transition-colors"
                            disabled={isSubmitting}
                        >
                            {isSubmitting ? (
                                <>
                                    <Trace className="mr-2 h-4 w-4" label={null} />
                                    Initializing...
                                </>
                            ) : (
                                "Initialize and become admin"
                            )}
                        </Button>
                    </CardFooter>
                </form>
            </Card>
        </div>
    );
};

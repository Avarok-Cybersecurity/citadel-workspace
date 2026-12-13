import React from 'react';
import { Button } from '@/components/ui/button';
import { OS_ICONS } from '@/components/icons/os-icons';
import { releaseAssetUrl, type AgentPlatform, type InstallerFamily } from '@/lib/agent-download';
import { AGENT_SETUP_COPY } from '@/lib/agent-setup-copy';
import type { AdvancedSetup } from '@/lib/connection-states/connection-states';
import { AgentSetupAdvancedPanel } from './AgentSetupAdvanced';
import { DownloadButton, FAMILY_INSTALLER, LinuxAppImageButton, Steps } from './OneClickInstall';
import { runCommandForThisPage } from './run-command';

/**
 * The connection dialog's install pieces (connection-states.ts "Not installed", and the reinstall
 * download in the advanced section): the same assets and steps as AgentSetup, laid out as the
 * approved design has them -- one download for the detected OS, the steps behind a disclosure.
 */

/** The dialog's primary button: the detected OS's installer, named for the OS. */
export const InstallerDownload: React.FC<{ family: InstallerFamily; className: string }> = ({ family, className }) => {
  const installer: (typeof FAMILY_INSTALLER)[InstallerFamily] = FAMILY_INSTALLER[family];
  const OsIcon: React.FC<{ className?: string }> = OS_ICONS[installer.mark];
  return (
    <Button className={className} asChild>
      <a href={releaseAssetUrl(installer.asset)} download={installer.asset} data-testid={installer.testId}>
        <OsIcon className="h-4 w-4" />
        {AGENT_SETUP_COPY.modal.buttons[family]}
      </a>
    </Button>
  );
};

/** The install steps for each family: the Mac's note is the dialog's shorter one. */
const HOW_TO_INSTALL: Readonly<Record<InstallerFamily, { steps: readonly string[]; note: string | null }>> = {
  mac: { steps: AGENT_SETUP_COPY.mac.steps, note: AGENT_SETUP_COPY.modal.macNote },
  windows: { steps: AGENT_SETUP_COPY.windows.steps, note: AGENT_SETUP_COPY.windows.note },
  linux: { steps: AGENT_SETUP_COPY.linux.debSteps, note: null },
};

export const HowToInstall: React.FC<{ family: InstallerFamily }> = ({ family }) => (
  <div data-testid="connection-how-to-install">
    <Steps steps={HOW_TO_INSTALL[family].steps} />
    {HOW_TO_INSTALL[family].note !== null && <p className="text-muted-foreground mt-2">{HOW_TO_INSTALL[family].note}</p>}
  </div>
);

/** The advanced section's contents in the dialog: the installers it adds, then today's contents. */
export const ModalAdvancedSetup: React.FC<{
  candidates: readonly AgentPlatform[];
  family: InstallerFamily | undefined;
  adds: Exclude<AdvancedSetup, 'none'>;
}> = ({ candidates, family, adds }) => {
  const reinstall: boolean = adds === 'reinstall' && family !== undefined;
  const appImage: boolean = family === 'linux';
  return (
    <div className="min-w-0 text-left" data-testid="agent-setup-advanced">
      {(reinstall || appImage) && (
        <div className="mb-3 flex flex-wrap gap-2" data-testid="connection-reinstall">
          {reinstall && family !== undefined && (
            <DownloadButton {...FAMILY_INSTALLER[family]} label={AGENT_SETUP_COPY.modal.buttons[family]} variant="secondary" />
          )}
          {appImage && <LinuxAppImageButton />}
        </div>
      )}
      <AgentSetupAdvancedPanel runCommand={runCommandForThisPage(candidates)} />
    </div>
  );
};

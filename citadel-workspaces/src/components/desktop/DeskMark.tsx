/**
 * The workspace's mark on the desktop's Start button and the phone's launcher button: its logo
 * as the top bar reads it (an uploaded image, else the theme's emoji), and the Citadel mark
 * where a workspace has neither, or its image cannot be drawn. It stands on a chip of the card colour, so it reads on the
 * button's colour in both schemes; the button's own text names it, so the mark is not announced.
 */
import { useState } from 'react';
import { CitadelLogo } from '@/components/brand/CitadelLogo';
import { useWorkspace } from '@/contexts/WorkspaceContext';
import { useWorkspaceLogo } from '@/components/layout/sidebar/use-workspace-logo';
import type { WorkspaceLogo } from '@/lib/workspace-metadata-service';

const CHIP: string = 'desk-brand flex h-[24px] w-[24px] flex-none items-center justify-center overflow-hidden rounded-[7px]';

export function DeskMarkOf({ logo }: { logo: WorkspaceLogo }): JSX.Element {
  const [broken, setBroken] = useState<string | null>(null);
  if (logo.type === 'image' && logo.data !== broken) return <span aria-hidden="true" className={CHIP} data-testid="desk-brand" data-brand="image"><img src={logo.data} alt="" onError={(): void => setBroken(logo.data)} className="h-full w-full object-cover" /></span>;
  if (logo.type === 'emoji' && logo.data.trim() !== '') return <span aria-hidden="true" className={`${CHIP} text-[15px] leading-none`} data-testid="desk-brand" data-brand="emoji">{logo.data}</span>;
  return <span aria-hidden="true" className={CHIP} data-testid="desk-brand" data-brand="citadel"><CitadelLogo variant="mark" height={16} /></span>;
}

export function DeskMark(): JSX.Element {
  const { state } = useWorkspace();
  return <DeskMarkOf logo={useWorkspaceLogo(state.workspace?.name ?? '')} />;
}

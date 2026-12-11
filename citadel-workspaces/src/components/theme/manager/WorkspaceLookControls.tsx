import { useEffect, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { defaultTheme } from '@/lib/theme/presets';
import WorkspaceService from '@/lib/workspace-service';
import { describeFailure } from '@/lib/failure-message';
import { recovery } from '@/lib/recovery-route/recovery';
import { recoveryToast } from '@/components/recovery-route/recovery-toast';
import { serializeThemeChoice } from '@/lib/theme/material/appearance-serialization';
import { rememberedWorkspaceChoice } from '@/lib/theme/material/workspace-memory';
import { deviceStorage, lookStore } from '@/lib/theme/material/browser-look';
import { MATERIAL_LABELS, STRENGTH_LABELS, describeChoice } from '@/lib/theme/material/look-labels';
import { GLASS_STRENGTHS, MATERIALS, type AppearanceChoice, type GlassStrength, type Material } from '@/lib/theme/material/material-types';
import { workspaceAppearance, type WorkspaceChoice } from '@/lib/theme/material/theme-choice';
import { useLookInputs } from '../LookSync';
import { OptionGroup, type LookOption } from './OptionGroup';
import type { LookInputs } from '@/lib/theme/material/look-store';

const MATERIAL_OPTIONS: LookOption<Material>[] = [...MATERIALS].reverse().map((m: Material): LookOption<Material> => ({ value: m, ...MATERIAL_LABELS[m] }));
const STRENGTH_OPTIONS: LookOption<GlassStrength>[] = GLASS_STRENGTHS.map((s: GlassStrength): LookOption<GlassStrength> => ({ value: s, ...STRENGTH_LABELS[s] }));

interface WorkspaceLookControlsProps {
  canEdit: boolean;
  workspaceId: string | undefined;
}

/**
 * The workspace's default material and glass strength: what every member sees unless they chose
 * otherwise for themselves. A change is shown at once as a preview, to this window only, and reaches
 * everyone when saved. Someone who may not change it is told what it is.
 */
export function WorkspaceLookControls({ canEdit, workspaceId }: WorkspaceLookControlsProps): JSX.Element {
  const inputs: LookInputs = useLookInputs();
  const remembered: WorkspaceChoice = useMemo((): WorkspaceChoice => rememberedWorkspaceChoice(deviceStorage()), []);
  const workspace: WorkspaceChoice = inputs.workspace ?? remembered;
  const saved: AppearanceChoice = workspaceAppearance(workspace);
  const [staged, setStaged] = useState<AppearanceChoice | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const shown: AppearanceChoice = staged ?? saved;

  // Leaving with an unsaved change must not leave this window showing a look nobody chose.
  useEffect(() => (): void => lookStore.set({ previewAppearance: null }), []);

  const stage = (next: AppearanceChoice): void => {
    const changed: boolean = next.material !== saved.material || next.strength !== saved.strength;
    setStaged(changed ? next : null);
    lookStore.set({ previewAppearance: changed ? next : null });
  };

  const save = async (): Promise<void> => {
    if (staged === null || workspaceId === undefined) return;
    setSaving(true);
    try {
      await WorkspaceService.updateWorkspaceTheme(serializeThemeChoice(workspace.savedTheme ?? defaultTheme(), staged), workspaceId);
      // Shown as saved straight away; the server's announcement of the new metadata confirms it.
      lookStore.set({ workspace: { savedTheme: workspace.savedTheme ?? defaultTheme(), appearance: staged }, previewAppearance: null });
      setStaged(null);
    } catch (error: unknown) {
      recoveryToast(recovery('action.failed', { retry: save }), { title: "The workspace's look was not saved", description: describeFailure(error, 'The server did not say why.') });
    } finally {
      setSaving(false);
    }
  };

  if (!canEdit) {
    return <p className="text-xs text-muted-foreground" data-testid="workspace-look-readonly">The workspace uses {describeChoice(saved)}.</p>;
  }
  return (
    <div className="space-y-3" data-testid="workspace-look-controls">
      <OptionGroup<Material> testId="workspace-material" legend="Material for everyone" description="Members who chose their own keep it."
        options={MATERIAL_OPTIONS} value={shown.material} disabled={saving} onChange={(material: Material): void => stage({ ...shown, material })} />
      {shown.material === 'glass' && (
        <OptionGroup<GlassStrength> testId="workspace-strength" legend="Glass strength for everyone"
          options={STRENGTH_OPTIONS} value={shown.strength} disabled={saving} onChange={(strength: GlassStrength): void => stage({ ...shown, strength })} />
      )}
      {staged !== null && (
        <div className="flex flex-wrap items-center gap-2">
          <p className="min-w-0 flex-1 text-xs text-muted-foreground" role="status">You are previewing {describeChoice(staged)}. Nobody else sees it until you save.</p>
          <Button variant="outline" className="min-h-[44px]" disabled={saving} onClick={(): void => stage(saved)}>Discard</Button>
          <Button className="min-h-[44px]" disabled={saving} data-testid="workspace-look-save" onClick={(): void => { void save(); }}>{saving ? 'Saving…' : 'Save for everyone'}</Button>
        </div>
      )}
    </div>
  );
}

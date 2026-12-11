import { useEffect, useMemo, useState } from 'react';
import { useTheme } from 'next-themes';
import { Button } from '@/components/ui/button';
import { PRESET_THEMES, defaultTheme } from '@/lib/theme/presets';
import { toCssColor } from '@/lib/theme/hsl';
import type { ThemeMode, WorkspaceTheme } from '@/lib/theme/theme-types';
import { rememberedWorkspaceChoice } from '@/lib/theme/material/workspace-memory';
import { deviceStorage, setPersonalChoice } from '@/lib/theme/material/browser-look';
import { MATERIAL_LABELS, STRENGTH_LABELS, describeChoice } from '@/lib/theme/material/look-labels';
import { GLASS_STRENGTHS, MATERIALS, type GlassStrength, type Material } from '@/lib/theme/material/material-types';
import { overridesAnything, workspaceAppearance, type PersonalChoice, type WorkspaceChoice } from '@/lib/theme/material/theme-choice';
import { resolveLook } from '@/lib/theme/material/look-painter';
import { useLookInputs } from '../LookSync';
import { LookPreview } from './LookPreview';
import { OptionGroup, type LookOption } from './OptionGroup';
import type { ThemePalette } from '@/lib/theme/theme-types';
import type { LookInputs } from '@/lib/theme/material/look-store';
import type { AppearanceChoice } from '@/lib/theme/material/material-types';

/** One answer changed: a value, or undefined for "whatever the workspace uses". */
type ChoicePatch = { material: Material | undefined } | { strength: GlassStrength | undefined } | { palette: string | undefined };
type Follow = 'workspace';
const FOLLOW: Follow = 'workspace';
type ColorMode = 'light' | 'dark' | 'system';
const MODE_OPTIONS: readonly LookOption<ColorMode>[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System', hint: 'Follows this device' },
];

function Swatch({ theme, mode }: { theme: WorkspaceTheme; mode: ThemeMode }): JSX.Element {
  const palette: ThemePalette = mode === 'dark' ? theme.dark : theme.light;
  return (
    <span aria-hidden="true" className="flex h-[24px] w-[36px] shrink-0 overflow-hidden rounded-md border border-border">
      <span className="flex-1" style={{ background: toCssColor(palette.background) }} />
      <span className="flex-1" style={{ background: toCssColor(palette.primary) }} />
      <span className="flex-1" style={{ background: toCssColor(palette.primaryAccent) }} />
    </span>
  );
}

/**
 * The theme manager's personal half: four independent questions (light or dark, material, glass
 * strength, colours), each answerable with "whatever the workspace uses". A choice applies at once
 * and is kept on this device. Glass strength is only asked while the material in effect is glass.
 */
export function LookManager(): JSX.Element {
  const inputs: LookInputs = useLookInputs();
  const { theme: storedMode, setTheme, resolvedTheme } = useTheme();
  const [mounted, setMounted] = useState<boolean>(false);
  const [notKept, setNotKept] = useState<boolean>(false);
  useEffect((): void => setMounted(true), []);

  const remembered: WorkspaceChoice = useMemo((): WorkspaceChoice => rememberedWorkspaceChoice(deviceStorage()), []);
  const workspace: WorkspaceChoice = inputs.workspace ?? remembered;
  const { theme, choice } = resolveLook(inputs, remembered);
  const mode: ThemeMode = resolvedTheme === 'light' ? 'light' : 'dark';
  const personal: PersonalChoice = inputs.personal;
  const fromWorkspace: AppearanceChoice = workspaceAppearance(workspace);
  const workspaceTheme: WorkspaceTheme = workspace.savedTheme ?? defaultTheme();

  const choose = (patch: ChoicePatch): void => {
    const next: PersonalChoice = { ...personal };
    if ('material' in patch) { if (patch.material === undefined) delete next.material; else next.material = patch.material; }
    if ('strength' in patch) { if (patch.strength === undefined) delete next.strength; else next.strength = patch.strength; }
    if ('palette' in patch) { if (patch.palette === undefined) delete next.palette; else next.palette = patch.palette; }
    setNotKept(!setPersonalChoice(next));
  };
  const orFollow = <T extends string>(value: T | Follow): T | undefined => (value === FOLLOW ? undefined : value);

  const materialOptions: LookOption<Material | Follow>[] = [
    { value: FOLLOW, label: 'Workspace', hint: MATERIAL_LABELS[fromWorkspace.material].label },
    ...MATERIALS.map((m: Material): LookOption<Material> => ({ value: m, ...MATERIAL_LABELS[m] })).reverse(),
  ];
  const strengthOptions: LookOption<GlassStrength | Follow>[] = [
    { value: FOLLOW, label: 'Workspace', hint: STRENGTH_LABELS[fromWorkspace.strength].label },
    ...GLASS_STRENGTHS.map((s: GlassStrength): LookOption<GlassStrength> => ({ value: s, ...STRENGTH_LABELS[s] })),
  ];
  const paletteOptions: LookOption<string>[] = [
    { value: FOLLOW, label: 'Workspace', hint: workspaceTheme.name, swatch: <Swatch theme={workspaceTheme} mode={mode} /> },
    ...PRESET_THEMES.map((t: WorkspaceTheme): LookOption<string> => ({ value: t.id, label: t.name, swatch: <Swatch theme={t} mode={mode} /> })),
  ];

  return (
    <section className="space-y-4" aria-label="How Citadel looks for you" data-testid="look-manager">
      <LookPreview theme={theme} choice={choice} mode={mode} />

      <OptionGroup<ColorMode> testId="look-mode" legend="Light or dark" options={MODE_OPTIONS}
        value={mounted && (storedMode === 'light' || storedMode === 'dark' || storedMode === 'system') ? storedMode : 'dark'} onChange={setTheme} />

      <OptionGroup<Material | Follow> testId="look-material" legend="Material" description="How the bars, menus and dialogs are drawn. What you read and write is never see-through."
        options={materialOptions} value={personal.material ?? FOLLOW} onChange={(v: Material | Follow): void => choose({ material: orFollow(v) })} />

      {choice.material === 'glass' && (
        <OptionGroup<GlassStrength | Follow> testId="look-strength" legend="Glass strength" description="How much of what is behind shows through."
          options={strengthOptions} value={personal.strength ?? FOLLOW} onChange={(v: GlassStrength | Follow): void => choose({ strength: orFollow(v) })} />
      )}

      <OptionGroup<string> testId="look-palette" dense legend="Colours" options={paletteOptions}
        value={personal.palette !== undefined && PRESET_THEMES.some((t: WorkspaceTheme): boolean => t.id === personal.palette) ? personal.palette : FOLLOW}
        onChange={(v: string): void => choose({ palette: orFollow(v) })} />

      <div className="flex flex-wrap items-center gap-3">
        <p className="min-w-0 flex-1 text-xs text-muted-foreground">
          {overridesAnything(personal)
            ? `Your own choices apply on this device only. The workspace uses ${describeChoice(fromWorkspace)}, ${workspaceTheme.name}.`
            : 'You are using the workspace\'s look. Anything you change here applies on this device only.'}
          {notKept ? ' This device would not save your choice, so it lasts until this window closes.' : ''}
        </p>
        {overridesAnything(personal) && (
          <Button variant="outline" className="min-h-[44px]" data-testid="look-reset" onClick={(): void => setNotKept(!setPersonalChoice({}))}>
            Use the workspace&apos;s look
          </Button>
        )}
      </div>
    </section>
  );
}

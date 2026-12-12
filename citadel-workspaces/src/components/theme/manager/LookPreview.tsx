import { useMemo, type CSSProperties } from 'react';
import { paletteToCssVars } from '@/lib/theme/apply-theme';
import type { ThemeMode, WorkspaceTheme } from '@/lib/theme/theme-types';
import { deriveLook, type DerivedLook } from '@/lib/theme/material/derive-material';
import { describeLook, strengthCaveat } from '@/lib/theme/material/look-labels';
import { materialCssVars } from '@/lib/theme/material/material-css';
import type { AppearanceChoice } from '@/lib/theme/material/material-types';
import '@/styles/look-preview.css';

interface LookPreviewProps {
  theme: WorkspaceTheme;
  choice: AppearanceChoice;
  mode: ThemeMode;
}

/**
 * A small picture of the app in the chosen look, drawn from the same derived tokens the app itself
 * is painted with (styles/material.css, `.look-preview`), so it cannot show something the app will
 * not. The picture is decoration; what it shows is said in words beside it for a screen reader.
 */
export function LookPreview({ theme, choice, mode }: LookPreviewProps): JSX.Element {
  const look: DerivedLook = useMemo((): DerivedLook => deriveLook(mode === 'dark' ? theme.dark : theme.light, mode, choice), [theme, choice, mode]);
  const style: CSSProperties = useMemo((): CSSProperties => ({ ...paletteToCssVars(look.palette), ...materialCssVars(look) }) as CSSProperties, [look]);
  const caveat: string | null = strengthCaveat(look);
  return (
    <div className="space-y-2">
      <div
        className={`look-preview ${mode === 'dark' ? 'dark' : ''}`}
        data-material={choice.material}
        data-testid="look-preview"
        aria-hidden="true"
        style={style}
      >
        <div className="look-preview-top"><i /><b /></div>
        <div className="look-preview-side"><i /><i data-on="" /><i /><i /></div>
        <div className="look-preview-sheet">
          <span className="look-preview-them" />
          <span className="look-preview-me" />
          <span className="look-preview-them" style={{ width: '38%' }} />
        </div>
        <div className="look-preview-menu"><i /><i /><i /></div>
      </div>
      <p className="text-xs text-muted-foreground" data-testid="look-summary" role="status">
        Showing: {describeLook(theme, choice, mode)}.{caveat === null ? '' : ` ${caveat}`}
      </p>
    </div>
  );
}

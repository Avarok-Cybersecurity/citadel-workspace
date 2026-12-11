import { createRoot } from 'react-dom/client';
import '@/index.css';
import '@/styles/brand-tokens.css';
import '@/styles/touch-controls.css';
import '@/styles/material.css';
import { applyThemeLook } from '@/lib/theme/material/apply-material';
import { findPreset, defaultTheme } from '@/lib/theme/presets';
import { isGlassStrength, isMaterial } from '@/lib/theme/material/material-types';
import { SCENARIOS } from './scenarios.jsx';

const params = new URLSearchParams(location.search);
const wantsDark = params.has('theme') ? params.get('theme') === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
if (wantsDark) document.documentElement.classList.add('dark');
// A look, as LookSync applies it in the app: ?material=glass&strength=mist&palette=nord. Without
// `material` the page is classic with index.css's own tokens, which is what every older check measures.
if (isMaterial(params.get('material'))) {
  const strength = isGlassStrength(params.get('strength')) ? params.get('strength') : 'mist';
  applyThemeLook(findPreset(params.get('palette') ?? '') ?? defaultTheme(), wantsDark ? 'dark' : 'light', { material: params.get('material'), strength });
}
// The app's Lite motion tier, as applyMotionPreference sets it (lib/motion-state.ts).
if (params.get('motion') === 'lite') document.documentElement.classList.add('lite-motion');
// The page with no scenario lists them, for checks that measure every one (checks-dialog-footers).
window.harnessScenarios = Object.keys(SCENARIOS);
if (params.has('s')) {
  const Scenario = SCENARIOS[params.get('s')];
  if (!Scenario) throw new Error(`no scenario named ${params.get('s')}`);
  createRoot(document.getElementById('root')).render(<Scenario />);
}

/**
 * The consent pop-up's screens on a bare page, with fixture data and no backend: the shipped
 * ConsentFrame and ConsentScreenView, each screen chosen by `?step=` and the mode by `?mode=`.
 * check-oauth-consent.mjs drives it for screenshots, overflow, tap targets and axe. Not part of
 * the app: serve.mjs builds it on its own.
 */
import { createRoot } from 'react-dom/client';
import '@/index.css';
import '@/styles/brand-tokens.css';
import { paintHarnessLook } from '../harness-look';
import { ConsentFrame } from '@/oauth-popup/ConsentFrame';
import { AppThemeProvider } from '@/components/theme/AppThemeProvider';
import { COLOR_MODE_KEY } from '@/lib/theme/material/look-snapshot';
import { ConsentScreenView } from '@/oauth-popup/ConsentApp';
import { initialScreen, nextScreen, type ConsentScreen } from '@/oauth-popup/consent-state';
import { consentView, ISSUER } from '@/oauth-popup/__tests__/consent-fixtures';
import { AdmissionRefusal } from '@/lib/admission/refusal';
import { installHarnessTurnstile, ALWAYS_PASS } from './harness-turnstile';

const HOST: string = 'stealth.work.avarok.net';
const SERVER: string = `wss://${HOST}/`;

function screenFor(step: string): ConsentScreen {
  const signIn: ConsentScreen = initialScreen(false);
  const allow: ConsentScreen = nextScreen(nextScreen(signIn, { kind: 'submitted' }), { kind: 'described', view: consentView() });
  switch (step) {
    case 'proving': return initialScreen(true);
    case 'sign-in': return signIn;
    case 'sign-in-error': return { step: 'sign-in', busy: false, error: { message: 'That username and password do not match an account here.', admission: null } };
    // A workspace that asks for the check: its refusal publishes the widget, as a hosted one's does.
    case 'sign-in-turnstile': return {
      step: 'sign-in', busy: false,
      error: { message: 'required', admission: new AdmissionRefusal('admission_required', 'required', { siteKey: ALWAYS_PASS, identity: 'stealth' }) },
    };
    case 'allow': return allow;
    case 'done': return { step: 'done', outcome: { kind: 'authorized', code: 'cwc_fixture', iss: ISSUER }, appName: 'Lumen Notes' };
    case 'refused': return { step: 'refused', reason: 'stale_session', detail: '' };
    default: throw new Error(`no harness step '${step}'`);
  }
}

const params: URLSearchParams = new URLSearchParams(location.search);
installHarnessTurnstile();
const MODE: 'light' | 'dark' = params.get('mode') === 'light' ? 'light' : 'dark';
document.documentElement.classList.toggle('dark', MODE === 'dark');
// The mode as a device that chose it has it stored, which is what the colour-mode provider reads.
localStorage.setItem(COLOR_MODE_KEY, MODE);
paintHarnessLook(params);
const root: HTMLElement | null = document.getElementById('root');
if (root === null) throw new Error('harness page has no #root');
createRoot(root).render(
  <AppThemeProvider><ConsentFrame host={HOST}><ConsentScreenView screen={screenFor(params.get('step') ?? 'sign-in')} host={HOST} serverAddress={SERVER} flow={null} close={(): void => undefined} /></ConsentFrame></AppThemeProvider>,
);
(window as Window & { __consentReady?: boolean }).__consentReady = true;

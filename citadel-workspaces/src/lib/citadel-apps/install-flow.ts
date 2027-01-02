/**
 * The steps of installing one app: its listing, where to install it, consent, the server's work,
 * and the answer. Pure; AppFlow.tsx drives it and does the I/O.
 */
import type { AppInstall, AppSurface, Capability, InstallScope } from 'citadel-workspace-client-ts';
import type { AppsFailure } from '@/lib/workspace-service/apps-operations';
import { OFF_UNTIL_ALLOWED } from './capability-copy';
import type { ScopeChoice } from './scope-options';

export type FlowState =
  | { step: 'detail' }
  | { step: 'scope'; choice: ScopeChoice | null; people: string[] }
  | { step: 'consent'; scope: InstallScope; turnedOff: Capability[]; surfacesOff: AppSurface[] }
  | { step: 'installing'; scope: InstallScope; granted: Capability[]; surfaces: AppSurface[] | null }
  | { step: 'done'; install: AppInstall }
  | { step: 'failed'; scope: InstallScope; granted: Capability[]; surfaces: AppSurface[] | null; refusal: AppsFailure };

export type FlowEvent =
  | { kind: 'choose-scope' }
  | { kind: 'select'; choice: ScopeChoice | null; people: string[] }
  | { kind: 'consent'; scope: InstallScope }
  | { kind: 'toggle'; cap: Capability; on: boolean }
  | { kind: 'toggle-surface'; surface: AppSurface; on: boolean }
  | { kind: 'install'; granted: Capability[]; surfaces: AppSurface[] | null }
  | { kind: 'installed'; install: AppInstall }
  | { kind: 'refused'; refusal: AppsFailure }
  | { kind: 'back' };

export const START: FlowState = { step: 'detail' };

export function flowReducer(state: FlowState, event: FlowEvent): FlowState {
  switch (event.kind) {
    case 'choose-scope': return state.step === 'detail' ? { step: 'scope', choice: null, people: [] } : state;
    case 'select': return state.step === 'scope' ? { step: 'scope', choice: event.choice, people: event.people } : state;
    case 'consent': return state.step === 'scope' ? { step: 'consent', scope: event.scope, turnedOff: [...OFF_UNTIL_ALLOWED], surfacesOff: [] } : state;
    case 'toggle': {
      if (state.step !== 'consent') return state;
      const rest: Capability[] = state.turnedOff.filter((c: Capability) => c !== event.cap);
      return { ...state, turnedOff: event.on ? rest : [...rest, event.cap] };
    }
    case 'toggle-surface': {
      if (state.step !== 'consent') return state;
      const rest: AppSurface[] = state.surfacesOff.filter((s: AppSurface) => s !== event.surface);
      return { ...state, surfacesOff: event.on ? rest : [...rest, event.surface] };
    }
    case 'install': return state.step === 'consent' ? { step: 'installing', scope: state.scope, granted: event.granted, surfaces: event.surfaces } : state;
    // A retry is sent from the refusal itself (AppFlow.tsx), so its answer arrives at 'failed' too.
    case 'installed': return state.step === 'installing' || state.step === 'failed' ? { step: 'done', install: event.install } : state;
    case 'refused': return state.step === 'installing' || state.step === 'failed' ? { step: 'failed', scope: state.scope, granted: state.granted, surfaces: state.surfaces, refusal: event.refusal } : state;
    case 'back':
      if (state.step === 'scope') return START;
      if (state.step === 'consent' || state.step === 'failed') return { step: 'scope', choice: null, people: [] };
      return state;
  }
}

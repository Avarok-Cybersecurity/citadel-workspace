/**
 * The chat header's security chip (encryption and identity in one) and its phone form, a 12px
 * lock or warning coloured by state. A button that opens the identity screen when there is one.
 */
import { Lock, TriangleAlert } from 'lucide-react';
import type { IdentityMarkKind } from '@/lib/peer-identity/identity-copy';
import { securityChipOf, type SecurityChipState, type SecurityTone } from '@/lib/chat-header/security-chip';
import { STATUS_PILL } from './pill';

const FACE: Readonly<Record<SecurityTone, string>> = {
  safe: 'border-transparent bg-success/15 text-success-emphasis',
  neutral: 'border-transparent bg-foreground/10 text-muted-foreground',
  alert: 'border-destructive/40 bg-destructive/15 text-destructive-emphasis',
};

const GLYPH: Readonly<Record<SecurityTone, string>> = {
  safe: 'text-success-emphasis',
  neutral: 'text-muted-foreground',
  alert: 'text-destructive-emphasis',
};

function Icon({ state, className }: { state: SecurityChipState; className: string }): JSX.Element {
  const Glyph: typeof Lock = state.icon === 'warning' ? TriangleAlert : Lock;
  return <Glyph className={className} strokeWidth={2.2} aria-hidden="true" />;
}

interface SecurityChipProps {
  kind: IdentityMarkKind | null;
  /** Opens the identity screen; null where there is none to open (the chip is then only a statement). */
  onOpen: (() => void) | null;
  /** Said on hover: what opening it shows. */
  hint: string | null;
}

export function SecurityChip({ kind, onOpen, hint }: SecurityChipProps): JSX.Element {
  const state: SecurityChipState = securityChipOf(kind);
  const face: JSX.Element = (
    <span className={`${STATUS_PILL} ${FACE[state.tone]}`} data-testid="chat-security-chip" data-tone={state.tone} aria-hidden={onOpen === null ? undefined : true}>
      <Icon state={state} className="h-[12px] w-[12px]" />
      {state.label}
    </span>
  );
  if (onOpen === null) return face;
  // The button is the 24px target; the face inside it is the 22px chip the line is drawn around.
  return (
    <button type="button" onClick={onOpen} aria-label={state.name} title={hint ?? undefined} data-testid="peer-identity-mark" data-kind={kind ?? 'none'}
      className="tap-target inline-flex shrink-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {face}
    </button>
  );
}

/** A phone's status line: the chip's icon alone, coloured by state, its sentence for assistive tech. */
export function SecurityGlyph({ kind }: { kind: IdentityMarkKind | null }): JSX.Element {
  const state: SecurityChipState = securityChipOf(kind);
  return (
    <span className={`inline-flex shrink-0 items-center ${GLYPH[state.tone]}`} data-testid="chat-security-glyph" data-tone={state.tone}>
      <Icon state={state} className="h-[12px] w-[12px]" />
      <span className="sr-only">{state.name}</span>
    </span>
  );
}

/**
 * A labelled field of the Add TURN server form with its error under it: the error is linked by
 * aria-describedby and marks the control aria-invalid, and only once the field has been touched.
 */
import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import { FIELD, LABEL } from './network-styles';

export interface FieldA11y {
  id: string;
  'aria-invalid': boolean;
  'aria-describedby': string;
}

/** The attributes a control takes for its field: its id, and its error when shown. */
export function fieldA11y(id: string, error: string | null): FieldA11y {
  return { id, 'aria-invalid': error !== null, 'aria-describedby': `${id}-error` };
}

interface FormFieldProps {
  id: string;
  label: ReactNode;
  /** Shown only when not null: the caller decides whether the field was touched. */
  error: string | null;
  children: ReactNode;
}

export function FieldError({ id, error }: { id: string; error: string | null }): JSX.Element {
  return (
    <p id={`${id}-error`} className="m-0 flex items-start gap-[5px] text-[12px] text-destructive-emphasis empty:hidden" data-testid={`${id}-error`}>
      {error !== null && <><AlertTriangle className="mt-[2px] h-[12px] w-[12px] shrink-0" aria-hidden="true" />{error}</>}
    </p>
  );
}

export function FormField({ id, label, error, children }: FormFieldProps): JSX.Element {
  return (
    <div className={FIELD}>
      <label htmlFor={id} className={LABEL}>{label}</label>
      {children}
      <FieldError id={id} error={error} />
    </div>
  );
}

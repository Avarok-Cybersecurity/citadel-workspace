/**
 * A ribbon button that opens a small form (Link, Comment): FormDialog with the button as its
 * trigger.
 */
import { useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { FormDialog, type FieldState } from './FormDialog';
import { RibbonButton, type Shortcut } from './RibbonButton';

export type { FieldState } from './FormDialog';

export interface RibbonDialogProps {
  readonly testId: string;
  readonly label: string;
  readonly icon: LucideIcon;
  /** The words beside the button's icon. */
  readonly text: string;
  readonly shortcut?: Shortcut;
  readonly unavailable?: string | null;
  readonly title: string;
  readonly description: string;
  readonly submitLabel: string;
  /** Why the form cannot be submitted yet, shown under it; null when it can. */
  readonly invalid: string | null;
  /** The form holds something the person typed. */
  readonly dirty: boolean;
  readonly onSubmit: () => void;
  /** Cancel: the draft is discarded. */
  readonly onDiscard: () => void;
  readonly children: (field: FieldState) => ReactNode;
}

export function RibbonDialog({ testId, label, icon, text, shortcut, unavailable, ...form }: RibbonDialogProps): JSX.Element {
  const [open, setOpen] = useState<boolean>(false);
  const trigger: JSX.Element = <RibbonButton testId={testId} label={label} icon={icon} text={text} shortcut={shortcut} unavailable={unavailable} />;
  return <FormDialog testId={testId} open={open} onOpenChange={setOpen} trigger={trigger} {...form} />;
}

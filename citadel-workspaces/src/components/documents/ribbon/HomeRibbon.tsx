/**
 * The Home tab: Undo and Redo, Clipboard (with Select All), Font, Paragraph and Styles. On a
 * phone, Undo, Redo and Styles stand in the ribbon's one row (PhoneRibbon) instead.
 */
import { Redo2, Undo2 } from 'lucide-react';
import { ClipboardGroup } from './ClipboardGroup';
import { FontGroup } from './FontGroup';
import { ParagraphGroup } from './ParagraphGroup';
import { RibbonButton } from './RibbonButton';
import { RibbonGroup } from './RibbonToolbar';
import { RibbonOverflowToolbar } from './RibbonOverflowToolbar';
import { StylesGroup } from './StylesGallery';
import { useRibbon, type Ribbon } from './ribbon-context';

export function UndoButton(): JSX.Element {
  const { run }: Ribbon = useRibbon();
  return <RibbonButton testId="ribbon-undo" label="Undo" icon={Undo2} shortcut={{ key: 'Z' }} onPress={(): void => { void run({ name: 'undo' }, 'undo'); }} />;
}

export function RedoButton(): JSX.Element {
  const { run }: Ribbon = useRibbon();
  return <RibbonButton testId="ribbon-redo" label="Redo" icon={Redo2} shortcut={{ key: 'Y' }} onPress={(): void => { void run({ name: 'redo' }, 'redo'); }} />;
}

function UndoGroup(): JSX.Element {
  return (
    <RibbonGroup label="Undo" testId="ribbon-undo-group" collapses={false} icon={Undo2}>
      <UndoButton />
      <RedoButton />
    </RibbonGroup>
  );
}

export function HomeRibbon(): JSX.Element {
  const { compact }: Ribbon = useRibbon();
  return (
    <RibbonOverflowToolbar label="Home" testId="ribbon-home-toolbar">
      {!compact && <UndoGroup />}
      <ClipboardGroup />
      <FontGroup />
      <ParagraphGroup />
      {!compact && <StylesGroup />}
    </RibbonOverflowToolbar>
  );
}

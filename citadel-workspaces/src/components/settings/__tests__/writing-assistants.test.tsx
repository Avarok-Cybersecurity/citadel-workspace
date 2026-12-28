/**
 * "Allow writing assistants" against the real text boxes and the real store: off to begin with,
 * obeyed at once by boxes already on the screen, in this tab and in another, and never by a secret.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { MDXEditor } from '@/components/mdx/MDXEditor';
import { LoginPasswordField } from '@/components/LoginPasswordField';
import { PhraseConfirm } from '@/components/recovery/PhraseConfirm';
import { PhraseEntry } from '@/components/recovery/PhraseEntry';
import { DEFAULT_PRIVACY_SETTINGS, getPrivacySettings, savePrivacySettings } from '@/lib/privacy-settings';
import { WRITING_ASSISTANT_OPT_OUT } from '@/lib/writing-assistants';
import { WritingAssistantsRow } from '../WritingAssistantsRow';

function Row(): JSX.Element {
  const [allowed, setAllowed] = useState<boolean>(getPrivacySettings().allowWritingAssistants);
  return <WritingAssistantsRow allowed={allowed} onChange={(on: boolean): void => { setAllowed(on); savePrivacySettings({ ...getPrivacySettings(), allowWritingAssistants: on }); }} />;
}

const NAMES: readonly string[] = Object.keys(WRITING_ASSISTANT_OPT_OUT);
const optsOut = (box: Element): boolean[] => NAMES.map((name: string): boolean => box.getAttribute(name) === 'false');
const allOut: boolean[] = NAMES.map((): boolean => true);
const noneOut: boolean[] = NAMES.map((): boolean => false);
const toggle = (): void => { fireEvent.click(screen.getByRole('switch', { name: 'Allow writing assistants' })); };

beforeEach((): void => { localStorage.clear(); savePrivacySettings({ ...DEFAULT_PRIVACY_SETTINGS }); });
afterEach(cleanup);

describe('Allow writing assistants', () => {
  it('is off until someone turns it on', () => {
    expect(DEFAULT_PRIVACY_SETTINGS.allowWritingAssistants).toBe(false);
    render(<Row />);
    expect(screen.getByRole('switch', { name: 'Allow writing assistants' }).getAttribute('aria-checked')).toBe('false');
  });

  it('reaches the boxes already on the screen, both ways', () => {
    render(<><Row /><Input aria-label="one" /><Textarea aria-label="many" /><MDXEditor value="" onChange={(): void => undefined} placeholder="page" /></>);
    const boxes = (): Element[] => [screen.getByLabelText('one'), screen.getByLabelText('many'), screen.getByPlaceholderText('page')];
    for (const box of boxes()) expect(optsOut(box)).toEqual(allOut);
    toggle();
    for (const box of boxes()) expect(NAMES.map((name: string): boolean => box.hasAttribute(name))).toEqual(noneOut);
    toggle();
    for (const box of boxes()) expect(optsOut(box)).toEqual(allOut);
  });

  it('follows a change made in another tab', () => {
    render(<Textarea aria-label="many" />);
    localStorage.setItem('citadel:privacy-settings', JSON.stringify({ ...DEFAULT_PRIVACY_SETTINGS, allowWritingAssistants: true }));
    act((): void => { window.dispatchEvent(new StorageEvent('storage', { key: 'citadel:privacy-settings' })); });
    expect(optsOut(screen.getByLabelText('many'))).toEqual(noneOut);
  });

  it('never opens a password, shown or hidden, or a recovery phrase', () => {
    render(<>
      <Row />
      <LoginPasswordField value="" onChange={(): void => undefined} invalid={false} describedBy={undefined} />
      <PhraseEntry cells={['']} onChange={(): void => undefined} disabled={false} describedBy="none" />
      <PhraseConfirm words={Array.from({ length: 24 }, (): string => 'word')} onConfirmed={(): void => undefined} onShowAgain={(): void => undefined} onSkip={(): void => undefined} />
    </>);
    toggle();
    expect(optsOut(screen.getByLabelText('Password'))).toEqual(allOut);
    fireEvent.click(screen.getByRole('button', { name: 'Show password' }));
    expect(screen.getByLabelText('Password').getAttribute('type')).toBe('text');
    expect(optsOut(screen.getByLabelText('Password'))).toEqual(allOut);
    for (const word of [screen.getByTestId('recover-phrase-word'), ...screen.getAllByTestId('recovery-phrase-check-word')]) expect(optsOut(word)).toEqual(allOut);
  });

  it('says it is a request, and how to stop an extension for good', () => {
    render(<Row />);
    const said: string = document.body.textContent ?? '';
    expect(said).toMatch(/asks/);
    expect(said).toMatch(/can still read the page/);
    expect(said).not.toMatch(/block|prevent/i);
  });
});

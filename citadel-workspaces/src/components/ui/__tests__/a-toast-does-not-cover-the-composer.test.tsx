/**
 * On a desktop a toast must not land on the chat's Send button.
 *
 * Bottom-right was chosen as empty margin, but in a conversation the composer and its Send button
 * are bottom-right. Staging, live audit 2026-12-25, 1024px with a touchscreen: "Connected! Now
 * viewing auditowner's workspace" lay over Send, and a tap on Send landed on the toast. The
 * composer publishes its height (--composer-room) while it is on screen, and the desktop toaster's
 * bottom offset clears it; with no composer the variable is absent and the offset is Sonner's own.
 */
import { describe, it, expect, vi, afterEach, type Mock } from 'vitest';
import { render, cleanup, act, waitFor, type RenderResult } from '@testing-library/react';
import { toast } from 'sonner';
import { Toaster } from '../sonner';
import { MessageInput } from '@/components/chat/pane/MessageInput';

vi.mock('next-themes', (): { useTheme: () => { theme: string } } => ({ useTheme: (): { theme: string } => ({ theme: 'light' }) }));
const isMobile: Mock = vi.fn();
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: (): unknown => isMobile() }));

afterEach(() => { cleanup(); toast.dismiss(); });

async function toasterStyle(): Promise<CSSStyleDeclaration> {
  act(() => { toast('probe'); });
  await waitFor(() => expect(document.querySelector('[data-sonner-toaster]')).not.toBeNull());
  return (document.querySelector('[data-sonner-toaster]') as HTMLElement).style;
}

function Composer(): JSX.Element {
  return (
    <MessageInput
      features={{ markdown: true, documents: true, files: true }} testId="composer" inputMessage="" messageType="text" recent={null} recipient="Ada"
      showMarkdownPreview={false} paused={false} isSending={false} awaitingAcceptFrom={null}
      onInputChange={vi.fn()} onInputFocus={vi.fn()} onInputBlur={vi.fn()} onSubmit={vi.fn()}
      onFileClick={vi.fn()} stagedFiles={[]} onUnstageFile={vi.fn()} linkCard={null} onRemoveLinkCard={vi.fn()} fileDestination={null} destinationEndToEnd={false}
      onFormat={vi.fn()} onTogglePreview={vi.fn()} onMessageTypeChange={vi.fn()} />
  );
}

describe('a toast and the composer', () => {
  it('on a desktop, rises above whatever room the composer takes', async () => {
    isMobile.mockReturnValue(false);
    render(<Toaster />);
    expect((await toasterStyle()).getPropertyValue('--offset-bottom')).toContain('var(--composer-room');
  });

  it('the composer publishes its room while it is on screen, and takes it back when it goes', () => {
    const view: RenderResult = render(<Composer />);
    expect(document.documentElement.style.getPropertyValue('--composer-room')).toMatch(/px$/);
    view.unmount();
    expect(document.documentElement.style.getPropertyValue('--composer-room')).toBe('');
  });
});

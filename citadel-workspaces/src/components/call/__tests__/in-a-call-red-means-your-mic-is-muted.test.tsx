/**
 * In a call, red means one thing: your mic is muted. An audio call has its camera off by design,
 * and it was drawn in the destructive fill, so every audio call looked like something had gone
 * wrong. The camera and screen share are neutral while off and take the primary fill when on;
 * only the mic turns red, and only when it is muted. Checked on the desktop header and in the
 * phone's More tray, the two places those controls are drawn.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render, screen, type RenderResult } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CallContext } from '@/lib/call/call-context';
import type { CallState } from '@/lib/call/call-state';
import { aCall, callContext, VIDEO } from '@/test-utils/call-fixtures';
import { CallHeaderStrip } from '../CallHeaderStrip';

const RED: RegExp = /\bbg-destructive\b/;
const PRIMARY: RegExp = /\bbg-primary\b/;

function strip(call: CallState): RenderResult {
  return render(
    <CallContext.Provider value={{ ...callContext(), call }}>
      <CallHeaderStrip call={call} title="Design lead" path={null} />
    </CallContext.Provider>,
  );
}

const look = (testId: string): string => screen.getByTestId(testId).className;

describe('in a call, red means your mic is muted', () => {
  it('draws an audio call’s camera and screen share neutral, not red', () => {
    strip(aCall());
    expect(look('call-toggle-camera')).not.toMatch(RED);
    expect(look('call-toggle-screen')).not.toMatch(RED);
    expect(look('call-toggle-camera')).not.toMatch(PRIMARY);
    expect(look('call-toggle-mic')).not.toMatch(RED);
  });

  it('turns the mic red when it is muted, and nothing else', () => {
    strip(aCall({ selfMedia: { audio: false, video: false, screen: false } }));
    expect(look('call-toggle-mic')).toMatch(RED);
    expect(look('call-toggle-camera')).not.toMatch(RED);
  });

  it('gives the camera and a shared screen the primary fill while they are on', () => {
    strip(aCall({ selfMedia: { ...VIDEO, screen: true } }));
    expect(look('call-toggle-camera')).toMatch(PRIMARY);
    expect(look('call-toggle-screen')).toMatch(PRIMARY);
  });

  describe('on a phone, in the More tray', () => {
    const width: number = window.innerWidth;
    beforeEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); });
    afterEach((): void => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: width }); });

    it('keeps the camera and screen share neutral while off', async () => {
      strip(aCall());
      await userEvent.click(screen.getByTestId('call-more'));
      expect(look('call-toggle-camera')).not.toMatch(RED);
      expect(look('call-toggle-screen')).not.toMatch(RED);
    });

    it('lays its controls out in one row, none left alone on a second', async () => {
      strip(aCall());
      await userEvent.click(screen.getByTestId('call-more'));
      const row: HTMLElement = screen.getByTestId('call-more-row');
      expect(row.className).not.toMatch(/\bgrid-cols-/);
      for (const slot of Array.from(row.children)) expect((slot as HTMLElement).className).toMatch(/\bflex-1\b/);
    });
  });
});

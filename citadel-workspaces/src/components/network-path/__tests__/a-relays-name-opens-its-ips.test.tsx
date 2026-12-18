/**
 * A relay's host name opens the IPs the agent resolved it to: on a mouse hover, on a click or tap
 * (which pins it), and closes on Escape, on the mouse leaving a hover-opened one, and on a second
 * click. A touch's pointer does not open it on its own: a finger has no hover, so the tap does. A
 * name the agent did not resolve says so. The production component; real layout and keyboard focus
 * are measured in a browser (polish-harness checks-network-path-relay-ips.mjs).
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { RelayAddress } from '../RelayAddress';

afterEach(cleanup);

/**
 * jsdom has no PointerEvent, so a fired pointer event carries no `pointerType` and a mouse could not
 * be told from a finger. The browser's own shape, enough of it for that: a MouseEvent with the type.
 */
class JsdomPointerEvent extends MouseEvent {
  readonly pointerType: string;
  constructor(type: string, init: PointerEventInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? '';
  }
}
beforeAll(() => { if (typeof window.PointerEvent === 'undefined') vi.stubGlobal('PointerEvent', JsdomPointerEvent); });
afterAll(() => { vi.unstubAllGlobals(); });

const HOST: string = 'turn1.example.net';
const IPS: readonly string[] = ['203.0.113.7', '2001:db8::7'];

function trigger(ips: readonly string[] | null): HTMLElement {
  render(<RelayAddress host={HOST} ips={ips} size="inline" />);
  return screen.getByTestId('np-relay-address');
}

const popover = (): HTMLElement | null => screen.queryByTestId('np-relay-ips');

describe('a relay\'s host name', () => {
  it('stays visible and names nothing else', () => {
    const name: HTMLElement = trigger(IPS);
    expect(name.textContent).toBe(HOST);
    expect(popover()).toBeNull();
  });

  it('opens its IPs on a mouse hover, and closes when the mouse leaves', () => {
    const name: HTMLElement = trigger(IPS);
    fireEvent.pointerOver(name, { pointerType: 'mouse' });
    expect(popover()?.textContent).toContain('203.0.113.7');
    expect(popover()?.textContent).toContain('2001:db8::7');
    fireEvent.pointerOut(name, { pointerType: 'mouse' });
    expect(popover()).toBeNull();
  });

  it('does not open for a touch pointer alone; the tap that follows opens it', () => {
    const name: HTMLElement = trigger(IPS);
    fireEvent.pointerOver(name, { pointerType: 'touch' });
    expect(popover()).toBeNull();
    fireEvent.click(name);
    expect(popover()?.textContent).toContain('203.0.113.7');
    // A touch leaving does not close a tapped one; a second tap does.
    fireEvent.pointerOut(name, { pointerType: 'touch' });
    expect(popover()).not.toBeNull();
    fireEvent.click(name);
    expect(popover()).toBeNull();
  });

  it('pins a hover-opened popover on a click, so the mouse may leave it', () => {
    const name: HTMLElement = trigger(IPS);
    fireEvent.pointerOver(name, { pointerType: 'mouse' });
    fireEvent.click(name);
    fireEvent.pointerOut(name, { pointerType: 'mouse' });
    expect(popover()).not.toBeNull();
  });

  it('closes on Escape', () => {
    const name: HTMLElement = trigger(IPS);
    fireEvent.click(name);
    expect(popover()).not.toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    expect(popover()).toBeNull();
  });

  it('says neutrally when the agent has not resolved it', () => {
    const name: HTMLElement = trigger(null);
    fireEvent.click(name);
    expect(screen.getByTestId('np-relay-ips-unresolved').textContent).toBe('Address not resolved');
    // Control: a resolved name gives its addresses and no such line.
    cleanup();
    fireEvent.click(trigger(IPS));
    expect(screen.queryByTestId('np-relay-ips-unresolved')).toBeNull();
  });
});

/**
 * Opening a bubble's context menu from something other than a right-click: a long press, the
 * keyboard's menu key, the "Message actions" button.
 *
 * The menu is Radix's ContextMenu (components/ui/context-menu), which opens only on a
 * `contextmenu` event at its trigger and places itself at that event's point. So each of those
 * openings sends one, at a point beside the bubble, and marks it as ours: the trigger's own
 * handler lets ours through and stops the browser's late copy of the same gesture.
 */

export interface MenuPoint {
  readonly x: number;
  readonly y: number;
}

/** The menu's drawn width (BubbleMenuContent), and the air it keeps from the window's edge. */
export const MENU_WIDTH_PX: number = 236;
const EDGE_PX: number = 8;

/**
 * The point itself where the menu fits to its right or, flipped, to its left. In a narrow window a
 * point near the middle has room on neither side, and the menu ran off the screen: there it is moved
 * left until the menu fits.
 */
export function fittingPoint(point: MenuPoint, windowWidth: number): MenuPoint {
  const needed: number = MENU_WIDTH_PX + EDGE_PX;
  if (windowWidth - point.x >= needed || point.x >= needed) return point;
  return { x: Math.max(0, windowWidth - needed), y: point.y };
}

const ours: WeakSet<Event> = new WeakSet<Event>();

/** Just under the bubble's start edge: the menu opens below what it is about, never over it. */
export function pointBelow(element: Element, isOwn: boolean): MenuPoint {
  const box: DOMRect = element.getBoundingClientRect();
  return { x: isOwn ? box.right : box.left, y: box.bottom + 4 };
}

export function openMenuAt(trigger: Element, point: MenuPoint): void {
  const at: MenuPoint = fittingPoint(point, window.innerWidth);
  const event: MouseEvent = new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true, button: 2, clientX: at.x, clientY: at.y,
  });
  ours.add(event);
  trigger.dispatchEvent(event);
}

export function isOurs(event: Event): boolean {
  return ours.has(event);
}

/** The keyboard's request for a context menu: the Menu key, or Shift+F10. */
export function isMenuKey(event: { key: string; shiftKey: boolean }): boolean {
  return event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10');
}

/**
 * A `contextmenu` the keyboard raised carries no pointer: some engines put it at the page's
 * corner. It is reopened beside the bubble instead.
 */
export function isPointless(event: { clientX: number; clientY: number }): boolean {
  return event.clientX === 0 && event.clientY === 0;
}

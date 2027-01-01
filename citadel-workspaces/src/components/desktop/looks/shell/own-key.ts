/**
 * Whether a key was pressed inside the element that hears it. React hands a key to every React
 * ancestor, and a dialog or menu opened from inside a window is the window's child in React though
 * it is drawn elsewhere on the page (a portal): its keys are its own, never the desktop's.
 */
export function isOwnKey(event: { readonly currentTarget: Element; readonly target: EventTarget }): boolean {
  return event.target instanceof Node && event.currentTarget.contains(event.target);
}

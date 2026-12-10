/**
 * Scoping a click to one file's own menu. A dropdown's content is portalled to the end of the
 * body, so it is not inside the bubble that opened it, and a menu that is closing is still in the
 * DOM while it animates out: a page-wide `getByTestId('chat-file-download')` matched the item of
 * every menu opened before, and a strict-mode violation failed every download after the first.
 * The open trigger names its own content in aria-controls; that id is the scope.
 */

/** The selector of the menu content a trigger controls; throws when the trigger names none. */
export function controlledContentSelector(ariaControls: string | null, what: string): string {
  if (ariaControls === null || ariaControls.trim() === '') throw new Error(`${what}: the open menu trigger names no menu (aria-controls is empty)`);
  if (/["\\]/.test(ariaControls)) throw new Error(`${what}: aria-controls ${JSON.stringify(ariaControls)} cannot be used as a selector`);
  return `[id="${ariaControls}"]`;
}

/** Throws unless a locator resolved to exactly one element: a click must not have a choice. */
export function requireExactlyOne(count: number, what: string): void {
  if (count !== 1) throw new Error(`${what} resolved to ${count} elements, expected exactly 1`);
}

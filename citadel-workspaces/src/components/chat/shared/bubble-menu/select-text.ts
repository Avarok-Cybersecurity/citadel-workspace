/** Marks the element whose text "Select text" selects: the bubble's message, not its footer. */
export const BUBBLE_TEXT_ATTRIBUTE: 'data-bubble-text' = 'data-bubble-text';

/** Selects everything inside `element`, as a long press on a desktop word would select a word. */
export function selectContents(element: Element): void {
  const selection: Selection | null = document.getSelection();
  if (selection === null) return;
  const range: Range = document.createRange();
  range.selectNodeContents(element);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Waits until the menu, dialog or popover that just appeared answers Escape. Radix ignores the key
 * until the render after the one that showed the layer, so a check that waits only for the layer to
 * be visible and presses at once can lose it: the layer stays, and the check fails on a busy runner.
 * That render is a task queued before the second frame here; the timeout runs after it.
 */
export const layerTakesKeys = (page) => page.evaluate(() => new Promise((done) => {
  requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 0)));
}));

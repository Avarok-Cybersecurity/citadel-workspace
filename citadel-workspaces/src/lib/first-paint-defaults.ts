/**
 * What the page looks like before any script runs, which the app's own defaults decide: the colour
 * mode the theme provider starts in (App.tsx) and the root font size the appearance settings start
 * at (appearance-settings.ts). Both are applied by script, so the build also writes them onto
 * index.html's <html> (src/build/first-paint-html.ts): otherwise the first paint used the light
 * tokens and a 16px root, and blinked to the app's dark ground and 14px type once the bundle ran.
 */
export const DEFAULT_COLOR_MODE: 'dark' = 'dark';
export const DEFAULT_ROOT_FONT_PX: 14 = 14;

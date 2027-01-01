/**
 * The app loading pane's own styles, carried in its lazy chunk and drawn as a <style> element
 * beside it rather than in the app's stylesheet: the landing page never shows a loading app, so
 * none of this belongs on its critical path. (A chunk stylesheet would cost the landing entry a
 * preload entry of its own; this costs it nothing.)
 */
export const APP_LOADING_CSS: string = `
/* A sheet of the document's paper while it loads: A4's proportions, as wide as the pane allows. */
.app-loading-sheet {
  width: min(560px, calc(100% - 32px));
  aspect-ratio: 210 / 297;
  padding: 40px;
}

.app-loading-card {
  width: min(320px, calc(100% - 32px));
}

/* Over the sheet's first lines, where the eye goes when a document opens. */
.app-loading-floating {
  top: 96px;
}
`;

/** The rules, once per mounted pane; identical copies are harmless and none outlives its pane. */
export function AppLoadingStyles(): JSX.Element {
  return <style data-app-loading-styles="">{APP_LOADING_CSS}</style>;
}

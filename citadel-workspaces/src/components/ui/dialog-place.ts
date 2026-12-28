/**
 * Where a centred dialog stands, for both of its kinds (dialog.tsx, alert-dialog.tsx): in the middle of,
 * and no taller than, what is visible (`--app-top`/`--app-height`, lib/pwa/keyboard-inset.ts). With the
 * iOS keyboard open the layout viewport keeps its full height, and a dialog centred on that is half
 * under the keyboard. Unset, the two fall back to the layout viewport.
 */
export const DIALOG_PLACE: string = 'fixed left-[50%] top-[calc(var(--app-top,0px)+var(--app-height,100dvh)/2)] max-h-[calc(var(--app-height,100dvh)-2rem)] translate-x-[-50%] translate-y-[-50%] overflow-y-auto';

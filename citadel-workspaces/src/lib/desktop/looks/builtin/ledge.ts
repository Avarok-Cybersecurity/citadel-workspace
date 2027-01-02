/** Ledge, as data: the windows everyone knows on a plain frame, a taskbar grouped by task, solid glyphs on filled plates. */
import type { LookSpec } from '../look-spec';

export const LEDGE_SPEC: LookSpec = {
  id: 'ledge',
  name: 'Ledge',
  about: 'Calm frames and plain colours.',
  tokens: { radius: 12, border: 1, controlRadius: 9, plateRadius: 29, titleHeight: 46, lift: 2, tint: 0, ground: 14, glass: 100, blur: 0, durationMs: 140 },
  frame: { grip: false, roundWhenSnapped: false },
  titleBar: { fill: 'tinted', focus: 'name' },
  iconPlate: 'square',
  glyphs: {
    style: 'solid',
    paths: {
      files: { d: 'M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v1H3zM3 11h18v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z' },
      apps: { d: 'M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M15 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z M4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z' },
      store: { d: 'M4 9h16l-1 10a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2zM8 8V7a4 4 0 0 1 8 0v1h-2V7a2 2 0 0 0-4 0v1z' },
      network: { d: 'M9 2h6v6h-2v3h6v5h3v6h-6v-6h1v-3H7v3h1v6H2v-6h3v-5h6V8H9z' },
      style: { d: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M16.500 13a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z' },
      tidy: { d: 'M4 4h7v16H4z M13 4h7v7h-7z M13 13h7v7h-7z' },
      map: { d: 'M11 4a7 7 0 1 0 4.200 12.600l4.100 4.100 1.400-1.400-4.100-4.100A7 7 0 0 0 11 4zm0 2a5 5 0 1 1 0 10 5 5 0 0 1 0-10zM8 10h6v2H8z' },
      close: { d: 'M11 2h2v10h-2z M7.100 5.300l1.300 1.600a6.500 6.500 0 1 0 7.200 0l1.300-1.600a8.500 8.500 0 1 1-9.800 0z' },
    },
  },
  controls: ['minimise', 'maximise', 'close'],
  motion: 'settle',
  backdrop: { art: 'bands', icons: true },
  topBar: 'plate',
  start: 'mark',
};

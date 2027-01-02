/** Altitude, as data: soft see-through windows over contour lines, a dock, and the map of desktops one zoom out. */
import type { LookSpec } from '../look-spec';

export const ALTITUDE_SPEC: LookSpec = {
  id: 'altitude',
  name: 'Altitude',
  about: 'Soft, see-through windows over contour lines.',
  tokens: { radius: 22, border: 1, controlRadius: 22, plateRadius: 50, titleHeight: 48, lift: 1, tint: 0, ground: 10, glass: 80, blur: 14, durationMs: 320 },
  frame: { grip: false, roundWhenSnapped: false },
  titleBar: { fill: 'bare', focus: 'underline' },
  iconPlate: 'ring',
  glyphs: {
    style: 'contour',
    paths: {
      files: { d: 'M3 8a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', echo: 'M7 14h10' },
      apps: { d: 'M5 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M15 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z', echo: 'M15 4h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M5 14h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1z' },
      store: { d: 'M6 8h12l1 11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z', echo: 'M9 11V7a3 3 0 0 1 6 0v4' },
      network: { d: 'M12 3a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z M5.500 16a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z M18.500 16a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z', echo: 'M12 8v4M5.500 16v-2a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v2' },
      style: { d: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', echo: 'M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z' },
      tidy: { d: 'M5 4h5a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z', echo: 'M14 4h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M14 13h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z' },
      map: { d: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M16 16l4 4', echo: 'M8 11h6' },
      close: { d: 'M18.400 6.600a9 9 0 1 1-12.800 0', echo: 'M12 3v9' },
    },
  },
  controls: ['minimise', 'maximise', 'close'],
  motion: 'zoom',
  backdrop: { art: 'contours', icons: true },
  topBar: 'capsules',
  start: 'mark',
};

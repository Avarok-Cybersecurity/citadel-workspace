/** The classic look, as data: gradient title bars, Start and a taskbar, in the spirit of early-2000s desktops. */
import type { LookSpec } from '../look-spec';

export const CLASSIC_SPEC: LookSpec = {
  id: 'classic',
  name: 'Classic',
  about: 'Coloured bars and title bars, in the spirit of early desktops.',
  tokens: { radius: 10, border: 1, controlRadius: 5, plateRadius: 22, titleHeight: 36, lift: 3, tint: 100, ground: 20, glass: 100, blur: 0, durationMs: 140 },
  frame: { grip: true, roundWhenSnapped: false },
  titleBar: { fill: 'gradient', focus: 'colour' },
  iconPlate: 'tile',
  glyphs: {
    style: 'line',
    paths: {
      files: { d: 'M6 14l1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.500H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.900a2 2 0 0 1 1.690.900l.810 1.200a2 2 0 0 0 1.670.900H18a2 2 0 0 1 2 2v2' },
      apps: { d: 'M4 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M15 3h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z M15 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-5a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z M4 14h5a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1z' },
      store: { d: 'M6 8h12l1 11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2z M9 11V7a3 3 0 0 1 6 0v4' },
      network: { d: 'M9 2h6v6H9z M2 16h6v6H2z M16 16h6v6h-6z M5 16v-4h14v4 M12 12V8' },
      style: { d: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M16.500 13a3.500 3.500 0 1 0 0 7 3.500 3.500 0 0 0 0-7z' },
      tidy: { d: 'M4 4h7v16H4z M13 4h7v7h-7z M13 13h7v7h-7z' },
      map: { d: 'M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M16 16l4 4 M8 11h6' },
      close: { d: 'M12 2v10 M18.400 6.600a9 9 0 1 1-12.770.040' },
    },
  },
  controls: ['minimise', 'maximise', 'close'],
  motion: 'rise',
  backdrop: { art: 'glow', icons: true },
  topBar: 'plate',
  start: 'word',
};

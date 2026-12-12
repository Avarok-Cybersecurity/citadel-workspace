/**
 * Imported by main.tsx for its effect: the look (palette, material, glass strength) is on the
 * document before React renders, the way applyAppearanceSettings puts the font size there. What is
 * painted is what this device last showed, or the default; LookSync takes over once mounted.
 *
 * `lookFontsDecided` settles once it is known whether this load uses Inter, and main.tsx renders only
 * then. The wait is at most FIRST_SCREEN_FONT_WAIT_MS, while the page shows the look's ground alone:
 * index.html preloads the faces with the html, so they are usually in hand before the bundle runs.
 */
import '@/styles/material.css';
import { markBackdropSupport } from './backdrop-support';
import { bootLook } from './boot-look';
import { deviceStorage } from './browser-look';
import { declareLookFonts } from './browser-fonts';

markBackdropSupport((property: string, value: string): boolean => typeof CSS !== 'undefined' && CSS.supports(property, value), document.documentElement);
const FIRST_SCREEN_FONT_WAIT_MS: number = 300;
export const lookFontsDecided: Promise<void> = declareLookFonts(document.documentElement, FIRST_SCREEN_FONT_WAIT_MS);
bootLook(deviceStorage(), window.matchMedia('(prefers-color-scheme: dark)').matches, document.documentElement);

/**
 * Imported by main.tsx for its effect: the look (palette, material, glass strength) is on the
 * document before React renders, the way applyAppearanceSettings puts the font size there. What is
 * painted is what this device last showed, or the default; LookSync takes over once mounted.
 */
import '@/styles/material.css';
import { markBackdropSupport } from './backdrop-support';
import { bootLook } from './boot-look';
import { deviceStorage } from './browser-look';
import { declareLookFonts } from './browser-fonts';

markBackdropSupport((property: string, value: string): boolean => typeof CSS !== 'undefined' && CSS.supports(property, value), document.documentElement);
declareLookFonts();
bootLook(deviceStorage(), window.matchMedia('(prefers-color-scheme: dark)').matches, document.documentElement);

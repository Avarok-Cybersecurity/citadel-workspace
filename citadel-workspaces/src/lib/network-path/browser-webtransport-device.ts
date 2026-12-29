/** This browser's WebTransport (browser-webtransport.ts), read once from its identity. */
import { createValueStore, type ValueStore } from '@/lib/value-store';
import { webTransportOfBrowser, type BrowserWebTransport } from './browser-webtransport';

type WithBrands = Navigator & { userAgentData?: { brands?: readonly { brand: string }[] } };

const brands: readonly { brand: string }[] | undefined = (navigator as WithBrands).userAgentData?.brands;

export const browserWebTransport: ValueStore<BrowserWebTransport> = createValueStore<BrowserWebTransport>(
  'browser-webtransport',
  webTransportOfBrowser({ userAgent: navigator.userAgent, brands: brands === undefined ? null : brands.map((b: { brand: string }): string => b.brand) }),
);

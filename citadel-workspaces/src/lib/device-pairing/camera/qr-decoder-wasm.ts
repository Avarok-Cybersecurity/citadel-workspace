/** The bundled QR decoder (zxing-wasm's reader), loaded on first use from this site's own assets. */
import { prepareZXingModule, readBarcodes, type ReadResult } from 'zxing-wasm/reader';
import readerWasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';

prepareZXingModule({
  overrides: { locateFile: (path: string, prefix: string): string => (path.endsWith('.wasm') ? readerWasmUrl : prefix + path) },
});

export async function decodeWithWasm(frame: ImageData): Promise<string[]> {
  const results: ReadResult[] = await readBarcodes(frame, { formats: ['QRCode'], tryHarder: true, maxNumberOfSymbols: 1 });
  return results.filter((r: ReadResult) => r.isValid).map((r: ReadResult) => r.text);
}

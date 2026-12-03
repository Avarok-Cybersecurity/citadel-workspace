/**
 * What family a file belongs to, read from its name: the one table every file surface draws from.
 *
 * The icon (file-icon.tsx), the file manager's coloured badge and the "kind" line under a file
 * all classify through here, so a name is never a PDF in one place and a generic file in another.
 * The extension is the text after the last dot, lower-cased, as `extensionOf` reads it for the
 * app openers: none for a dotfile (`.env`), and `a.tar.gz` is a `.gz` file.
 */
import { extensionOf } from '@/lib/citadel-apps/openers/file-extension';

export type FileFamily = 'pdf' | 'document' | 'sheet' | 'slides' | 'text' | 'image' | 'video' | 'audio' | 'archive' | 'code' | 'cad' | 'other';

/**
 * Each family's colour, in the familiar colour language (PDF red, Word blue, Excel green,
 * PowerPoint orange). Fixed hues, the same in either theme: each carries white 10px bold text at
 * 4.5:1 or better, which a-file-badge-is-readable computes from these values.
 */
export const FILE_FAMILY_COLOURS: Readonly<Record<FileFamily, string>> = {
  pdf: 'hsl(0 72% 42%)',
  document: 'hsl(218 75% 45%)',
  sheet: 'hsl(140 65% 27%)',
  slides: 'hsl(20 85% 37%)',
  text: 'hsl(215 20% 38%)',
  image: 'hsl(265 55% 48%)',
  video: 'hsl(320 60% 38%)',
  audio: 'hsl(195 90% 28%)',
  archive: 'hsl(36 90% 28%)',
  code: 'hsl(250 25% 30%)',
  cad: 'hsl(180 80% 24%)',
  other: 'hsl(235 12% 38%)',
};

/** A Map, not an object: `x.constructor` must not find Object's own property. */
const BY_EXTENSION: ReadonlyMap<string, { readonly family: FileFamily; readonly kind: string }> = new Map(([
  ['pdf', 'pdf', 'PDF document'],
  ['doc', 'document', 'Word document'], ['docx', 'document', 'Word document'], ['dotx', 'document', 'Word template'],
  ['odt', 'document', 'OpenDocument text'], ['rtf', 'document', 'Rich text document'],
  ['xls', 'sheet', 'Excel spreadsheet'], ['xlsx', 'sheet', 'Excel spreadsheet'], ['csv', 'sheet', 'CSV spreadsheet'],
  ['ods', 'sheet', 'OpenDocument spreadsheet'],
  ['ppt', 'slides', 'PowerPoint presentation'], ['pptx', 'slides', 'PowerPoint presentation'],
  ['key', 'slides', 'Keynote presentation'], ['odp', 'slides', 'OpenDocument presentation'],
  ['txt', 'text', 'Text document'], ['md', 'text', 'Markdown document'], ['mdx', 'text', 'MDX document'], ['log', 'text', 'Log file'],
  ['png', 'image', 'PNG image'], ['jpg', 'image', 'JPEG image'], ['jpeg', 'image', 'JPEG image'], ['gif', 'image', 'GIF image'],
  ['webp', 'image', 'WebP image'], ['svg', 'image', 'SVG image'], ['heic', 'image', 'HEIC image'], ['heif', 'image', 'HEIF image'],
  ['bmp', 'image', 'Bitmap image'], ['avif', 'image', 'AVIF image'], ['tif', 'image', 'TIFF image'], ['tiff', 'image', 'TIFF image'],
  ['mp4', 'video', 'MPEG-4 video'], ['m4v', 'video', 'MPEG-4 video'], ['mov', 'video', 'QuickTime video'],
  ['webm', 'video', 'WebM video'], ['mkv', 'video', 'Matroska video'], ['avi', 'video', 'AVI video'],
  ['mp3', 'audio', 'MP3 audio'], ['wav', 'audio', 'WAV audio'], ['m4a', 'audio', 'MPEG-4 audio'], ['aac', 'audio', 'AAC audio'],
  ['ogg', 'audio', 'Ogg audio'], ['oga', 'audio', 'Ogg audio'], ['flac', 'audio', 'FLAC audio'], ['opus', 'audio', 'Opus audio'],
  ['zip', 'archive', 'ZIP archive'], ['tar', 'archive', 'TAR archive'], ['gz', 'archive', 'Compressed archive'],
  ['tgz', 'archive', 'Compressed archive'], ['bz2', 'archive', 'Compressed archive'], ['xz', 'archive', 'Compressed archive'],
  ['7z', 'archive', '7-Zip archive'], ['rar', 'archive', 'RAR archive'],
  ['js', 'code', 'JavaScript source'], ['mjs', 'code', 'JavaScript source'], ['jsx', 'code', 'JavaScript source'],
  ['ts', 'code', 'TypeScript source'], ['tsx', 'code', 'TypeScript source'], ['rs', 'code', 'Rust source'],
  ['py', 'code', 'Python source'], ['json', 'code', 'JSON data'], ['html', 'code', 'HTML document'],
  ['css', 'code', 'CSS stylesheet'], ['toml', 'code', 'TOML data'], ['yaml', 'code', 'YAML data'], ['yml', 'code', 'YAML data'],
  ['sh', 'code', 'Shell script'],
  ['dwg', 'cad', 'AutoCAD drawing'], ['dxf', 'cad', 'CAD drawing'],
] as const).map(([ext, family, kind]): [string, { family: FileFamily; kind: string }] => [ext, { family, kind }]));

export function fileFamily(name: string): FileFamily {
  return BY_EXTENSION.get(extensionOf(name))?.family ?? 'other';
}

/** In words, for a details line: "Word document"; "XYZ file" for an unknown extension, "File" for none. */
export function fileKind(name: string): string {
  const ext: string = extensionOf(name);
  if (ext === '') return 'File';
  return BY_EXTENSION.get(ext)?.kind ?? `${ext.toUpperCase()} file`;
}

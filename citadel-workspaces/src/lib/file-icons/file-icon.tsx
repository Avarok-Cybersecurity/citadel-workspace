/**
 * A file's icon, from its name: input a file name, get the component that draws its icon.
 *
 * Components, not asset URLs. The drawing takes its colour from the same table as the file
 * manager's badge (FILE_FAMILY_COLOURS), which an .svg file could only copy; it is sized by the
 * caller's classes like every other icon here; and it costs no request, so it draws offline and
 * on first paint. Our own drawing -- a page with a folded corner and a coloured label band --
 * in the familiar colours; no vendor's logo artwork.
 */
import { FILE_FAMILY_COLOURS, fileFamily, type FileFamily } from './file-families';

export interface FileIconProps {
  className: string;
}

export type FileIconComponent = (props: FileIconProps) => JSX.Element;

/** The short word on each family's band; the generic page has none. */
const LABELS: Readonly<Record<FileFamily, string | null>> = {
  pdf: 'PDF', document: 'DOC', sheet: 'XLS', slides: 'PPT', text: 'TXT', image: 'IMG',
  video: 'VID', audio: 'AUD', archive: 'ZIP', code: '</>', cad: 'CAD', other: null,
};

/** Paper is white in both themes, as a page is; its outline is a mid grey that shows on either background. */
const PAPER: string = '#ffffff';
const OUTLINE: string = 'hsl(220 9% 58%)';

function glyph(family: FileFamily): FileIconComponent {
  const colour: string = FILE_FAMILY_COLOURS[family];
  const label: string | null = LABELS[family];
  function FileGlyph({ className }: FileIconProps): JSX.Element {
    return (
      <svg viewBox="0 0 24 24" className={className} aria-hidden="true" focusable="false" data-testid="file-type-icon" data-file-family={family}>
        <path d="M5 1.5h9.5L20 7v15.5H5z" fill={PAPER} stroke={OUTLINE} strokeWidth="1" strokeLinejoin="round" />
        <path d="M14.5 1.5V7H20" fill="none" stroke={OUTLINE} strokeWidth="1" strokeLinejoin="round" />
        {label === null ? (
          <path d="M8 11h9M8 14h9M8 17h6" stroke={colour} strokeWidth="1.4" strokeLinecap="round" />
        ) : (
          <>
            <rect x="2" y="11.5" width="17" height="7.5" rx="1.25" fill={colour} />
            <text x="10.5" y="17.1" textAnchor="middle" fontSize="5.4" fontWeight="700" fontFamily="system-ui, sans-serif" fill={PAPER}>{label}</text>
          </>
        )}
      </svg>
    );
  }
  FileGlyph.displayName = `FileGlyph(${family})`;
  return FileGlyph;
}

const GLYPHS: Readonly<Record<FileFamily, FileIconComponent>> = Object.fromEntries(
  (Object.keys(FILE_FAMILY_COLOURS) as FileFamily[]).map((family: FileFamily): [FileFamily, FileIconComponent] => [family, glyph(family)]),
) as Record<FileFamily, FileIconComponent>;

export function fileIconFor(name: string): FileIconComponent {
  return GLYPHS[fileFamily(name)];
}

/** The icon for a name, drawn: decoration beside the name, so hidden from assistive technology. */
export function FileTypeIcon({ name, className }: { name: string; className: string }): JSX.Element {
  const Icon: FileIconComponent = fileIconFor(name);
  return <Icon className={className} />;
}

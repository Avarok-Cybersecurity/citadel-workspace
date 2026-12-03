/**
 * One table says what family a file belongs to, by the text after its last dot, ignoring case.
 * The icon, the file manager's badge and the "kind" line all read it, so a name is classified
 * the same way everywhere it is drawn.
 *
 * No mocks: the map is pure, and the icon is rendered for real so that what it draws (its label
 * and its colour) is asserted, not just which function was returned.
 */
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { FILE_FAMILY_COLOURS, fileFamily, fileKind, type FileFamily } from '../file-families';
import { FileTypeIcon, fileIconFor, type FileIconComponent } from '../file-icon';

const CASES: ReadonlyArray<readonly [string, FileFamily]> = [
  ['report.pdf', 'pdf'],
  ['REPORT.PDF', 'pdf'],
  ['Q3.Report.Pdf', 'pdf'],
  ['letter.doc', 'document'],
  ['letter.DOCX', 'document'],
  ['payroll.xls', 'sheet'],
  ['payroll.xlsx', 'sheet'],
  ['export.csv', 'sheet'],
  ['deck.ppt', 'slides'],
  ['deck.PPTX', 'slides'],
  ['notes.txt', 'text'],
  ['README.md', 'text'],
  ['photo.png', 'image'],
  ['photo.jpg', 'image'],
  ['photo.JPEG', 'image'],
  ['loop.gif', 'image'],
  ['banner.webp', 'image'],
  ['logo.svg', 'image'],
  ['IMG_0001.HEIC', 'image'],
  ['clip.mp4', 'video'],
  ['clip.mov', 'video'],
  ['clip.webm', 'video'],
  ['song.mp3', 'audio'],
  ['memo.wav', 'audio'],
  ['memo.m4a', 'audio'],
  ['backup.zip', 'archive'],
  ['backup.tar', 'archive'],
  ['backup.tar.gz', 'archive'],
  ['backup.7z', 'archive'],
  ['backup.rar', 'archive'],
  ['main.js', 'code'],
  ['main.ts', 'code'],
  ['App.tsx', 'code'],
  ['lib.rs', 'code'],
  ['tool.py', 'code'],
  ['package.json', 'code'],
  ['index.html', 'code'],
  ['site.css', 'code'],
  ['plan.dwg', 'cad'],
  // The fallbacks: unknown, none, a dotfile (its dot starts the name), a trailing dot, empty.
  ['thing.xyz', 'other'],
  ['Makefile', 'other'],
  ['.env', 'other'],
  ['.gitignore', 'other'],
  ['draft.', 'other'],
  ['', 'other'],
  // A key an object would inherit is not an extension.
  ['x.constructor', 'other'],
  ['x.__proto__', 'other'],
];

describe('the file-family map', () => {
  it.each(CASES)('%s is %s', (name: string, family: FileFamily) => {
    expect(fileFamily(name)).toBe(family);
  });

  it('a multi-dot name is classified by its last extension only', () => {
    expect(fileFamily('photo.png.zip')).toBe('archive');
    expect(fileFamily('archive.zip.pdf')).toBe('pdf');
  });

  it('says what kind of file it is, with a plain fallback', () => {
    expect(fileKind('contract.DOCX')).toBe('Word document');
    expect(fileKind('backup.tar.gz')).toBe('Compressed archive');
    expect(fileKind('thing.xyz')).toBe('XYZ file');
    expect(fileKind('Makefile')).toBe('File');
    expect(fileKind('.env')).toBe('File');
  });
});

describe('the icon a name picks', () => {
  it.each(CASES)('%s draws the %s icon', (name: string, family: FileFamily) => {
    const Icon: FileIconComponent = fileIconFor(name);
    const { container } = render(<Icon className="h-5 w-5" />);
    const svg: SVGSVGElement | null = container.querySelector('svg');
    expect(svg?.getAttribute('data-file-family')).toBe(family);
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    expect(svg?.getAttribute('class')).toBe('h-5 w-5');
  });

  it('one component per family: two names of a family share it, two families do not', () => {
    expect(fileIconFor('a.pdf')).toBe(fileIconFor('B.PDF'));
    expect(fileIconFor('a.pdf')).not.toBe(fileIconFor('a.docx'));
    expect(fileIconFor('Makefile')).toBe(fileIconFor('thing.xyz'));
  });

  it('a PDF is a page labelled PDF in the PDF red', () => {
    const { container } = render(<FileTypeIcon name="Q3 report.pdf" className="h-6 w-6" />);
    expect(container.querySelector('text')?.textContent).toBe('PDF');
    const fills: string[] = [...container.querySelectorAll('[fill]')].map((el: Element): string => el.getAttribute('fill') ?? '');
    expect(fills).toContain(FILE_FAMILY_COLOURS.pdf);
  });

  it.each([
    ['letter.docx', 'DOC'], ['payroll.xlsx', 'XLS'], ['deck.pptx', 'PPT'], ['notes.txt', 'TXT'],
    ['backup.zip', 'ZIP'], ['lib.rs', '</>'], ['photo.png', 'IMG'], ['clip.mp4', 'VID'], ['song.mp3', 'AUD'], ['plan.dwg', 'CAD'],
  ])('%s is labelled %s', (name: string, label: string) => {
    const { container } = render(<FileTypeIcon name={name} className="h-6 w-6" />);
    expect(container.querySelector('text')?.textContent).toBe(label);
  });

  it('the generic page carries no label', () => {
    const { container } = render(<FileTypeIcon name="Makefile" className="h-6 w-6" />);
    expect(container.querySelector('text')).toBeNull();
    expect(container.querySelector('svg')?.getAttribute('data-file-family')).toBe('other');
  });
});

// Renders FRONT-DOOR.pdf from pdf/pdf-source.md. The diagram, tables and sections are pulled from the
// sibling documents at render time (SSOT): pdf-source.md holds only the narrative and the includes.
//
// usage: node render.mjs <node_modules dir that holds markdown-it and playwright>
// e.g.   node render.mjs ~/avarok/citadel-workspace/node_modules
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const modulesDir = process.argv[2];
if (!modulesDir) throw new Error('usage: node render.mjs <node_modules dir>');
const require = createRequire(join(resolve(modulesDir), 'noop.js'));
const MarkdownIt = require('markdown-it');
const { chromium } = require('playwright');

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel) => readFileSync(resolve(here, rel), 'utf8');

function tableStartingWith(text, firstHeaderCell) {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => l.startsWith(`| ${firstHeaderCell} |`));
  if (start < 0) throw new Error(`no table whose header starts with "${firstHeaderCell}"`);
  const end = lines.findIndex((l, i) => i > start && !l.startsWith('|'));
  return lines.slice(start, end < 0 ? undefined : end).join('\n');
}

function sectionStartingWith(text, heading) {
  const lines = text.split('\n');
  const start = lines.indexOf(heading);
  if (start < 0) throw new Error(`no section "${heading}"`);
  const level = heading.match(/^#+/)[0].length;
  const end = lines.findIndex(
    (l, i) => i > start && /^#+ /.test(l) && l.match(/^#+/)[0].length <= level,
  );
  return lines.slice(start, end < 0 ? undefined : end).join('\n').replace(/^## \d+\. /, '## ');
}

const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const md = new MarkdownIt({ html: true, linkify: false });
const source = read('pdf-source.md').replace(
  /<!-- (include-pre|include-table|include-section): (\S+)(?: \| (.+?))? -->/g,
  (_, kind, file, arg) => {
    const text = read(file);
    if (kind === 'include-pre') return `<pre class="wall">${escapeHtml(text)}</pre>`;
    if (kind === 'include-table') return tableStartingWith(text, arg);
    return sectionStartingWith(text, arg);
  },
);

const css = readFileSync(resolve(here, 'style.css'), 'utf8');
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">
<title>The front door, the wall, and Cloudflare transports</title><style>${css}</style></head>
<body>${md.render(source)}</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent(html, { waitUntil: 'load' });
  await page.pdf({
    path: resolve(here, '..', 'FRONT-DOOR.pdf'),
    format: 'A4',
    landscape: true,
    printBackground: true,
    margin: { top: '14mm', bottom: '14mm', left: '12mm', right: '12mm' },
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate:
      '<div style="font-size:8px;width:100%;text-align:center;color:#666">' +
      'Front door design summary · page <span class="pageNumber"></span> of ' +
      '<span class="totalPages"></span></div>',
  });
} finally {
  await browser.close();
}

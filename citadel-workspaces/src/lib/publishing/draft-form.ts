/**
 * The published page's form: what is in its fields, how that becomes the content that is saved, and
 * whether the page may be published now. Pure.
 */
import type { PublishContent, PublishFile, PublishingState } from 'citadel-workspace-client-ts';

/** The file every page opens with, the one this form edits; any others the draft holds are kept as they are. */
const ENTRY_FILE: string = 'index.html';

export interface DraftFields {
  title: string;
  description: string;
  html: string;
}

const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** What a page starts as: a small one that already reads well on a phone and in the dark. */
export function starterPage(workspaceName: string): string {
  const name: string = escaped(workspaceName);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${name}</title>
  <style>
    :root { color-scheme: light dark; }
    body { max-width: 40rem; margin: 0 auto; padding: 3rem 1.25rem; font: 1.1rem/1.6 system-ui, sans-serif; }
  </style>
</head>
<body>
  <h1>${name}</h1>
  <p>Say who you are and what you do.</p>
</body>
</html>
`;
}

/** The fields for the saved draft, or for a page nobody has written yet. */
export function fieldsOf(state: PublishingState, workspaceName: string): DraftFields {
  const content: PublishContent | undefined = state.draft?.content;
  if (content === undefined) return { title: workspaceName, description: '', html: starterPage(workspaceName) };
  const entry: PublishFile | undefined = content.files.find((file: PublishFile): boolean => file.path === ENTRY_FILE);
  return { title: content.title, description: content.description, html: entry?.text ?? '' };
}

export function contentOf(fields: DraftFields, state: PublishingState): PublishContent {
  const others: PublishFile[] = (state.draft?.content.files ?? []).filter((file: PublishFile): boolean => file.path !== ENTRY_FILE);
  return { title: fields.title, description: fields.description, files: [{ path: ENTRY_FILE, text: fields.html }, ...others] };
}

export const sameFields = (a: DraftFields, b: DraftFields): boolean =>
  a.title === b.title && a.description === b.description && a.html === b.html;

/** Why Publish does nothing now, in words, or null when it would publish the saved draft. */
export function whyNotPublish(state: PublishingState, unsaved: boolean): string | null {
  if (state.place === 'NotSetUp') return 'This workspace has no public address yet, so nothing can be published. Drafts are kept.';
  if (state.draft === null) return 'Save the draft first.';
  if (unsaved) return 'You have changes that are not saved. Save the draft, then publish it.';
  const live: string | undefined = state.releases.find((release): boolean => release.id === state.live)?.draft_hash;
  if (live === state.draft.hash && state.health === 'Up') return 'This draft is what visitors see now.';
  return null;
}

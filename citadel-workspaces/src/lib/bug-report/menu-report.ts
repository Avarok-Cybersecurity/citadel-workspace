/**
 * The report "Report a Bug" sends: what the person wrote, MENU_FIELDS, and how this window reached
 * the agent (connection-trace.ts: events and codes only, said as CONNECTION_SAID). Pure. No console
 * lines, no requests, no workspace address, no account (those belong to the longer reporter a
 * failure opens, which shows each item before it goes).
 *
 * MENU_FIELDS is both what is attached and what the form says is attached, so neither can be
 * changed without the other.
 */
import { matchPath } from 'react-router-dom';
import ROUTE_PATHS from '@/app-route-paths.json';
import { agentText, reducedBrowser } from './context';
import { redactNote } from './redact';
import { REPORT_FORMAT, fitted, type BugReport, type ContextItem } from './report-model';
import { MENU_SURFACE } from './request';
import type { ConnectionEvent } from './connection-trace';

export interface MenuReads {
  readonly build: string;
  readonly agentVersion: string | null;
  readonly agentOs: string | null;
  readonly userAgent: string;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly pathname: string;
  readonly connection: readonly ConnectionEvent[];
}

export interface MenuField {
  readonly key: string;
  readonly label: string;
  /** The words the form uses for it. */
  readonly said: string;
  readonly value: (reads: MenuReads) => string;
}

const PATTERNS: readonly string[] = Object.entries(ROUTE_PATHS).filter(([name]: [string, string]): boolean => name !== '$comment').map(([, path]: [string, string]): string => path);

/** The app's own name for the kind of page (`/groups/:groupId`); never the address itself. */
export function pageKind(pathname: string): string {
  return PATTERNS.find((path: string): boolean => matchPath(path, pathname) !== null) ?? 'unknown page';
}

export const MENU_FIELDS: readonly MenuField[] = [
  { key: 'build', label: 'App version', said: 'app version', value: (r: MenuReads): string => r.build },
  { key: 'agent', label: 'Citadel agent', said: 'agent version', value: agentText },
  { key: 'browser', label: 'Browser', said: 'browser and system', value: (r: MenuReads): string => reducedBrowser(r.userAgent) },
  { key: 'viewport', label: 'Screen size', said: 'window size', value: (r: MenuReads): string => `${r.viewportWidth} x ${r.viewportHeight}` },
  { key: 'route', label: 'Page', said: 'kind of page', value: (r: MenuReads): string => pageKind(r.pathname) },
];

/** The connection trace, in the form's words. */
export const CONNECTION_SAID: string = 'how this window reached the agent (times and codes, no content)';

/** The form's one line on what goes with the text. */
export function disclosure(fields: readonly MenuField[]): string {
  const said: readonly string[] = [...fields.map((field: MenuField): string => field.said), CONNECTION_SAID];
  return `Sent with it: ${said.slice(0, -1).join(', ')} and ${said.at(-1)}. Links, file names, email addresses, long numbers and keys in your text are removed first.`;
}

export function menuReport(note: string, reads: MenuReads): BugReport {
  return fitted({
    format: REPORT_FORMAT,
    surface: MENU_SURFACE,
    note: redactNote(note.trim()),
    contact: null,
    context: MENU_FIELDS.map((field: MenuField): ContextItem => ({ key: field.key, label: field.label, value: field.value(reads), removable: false })),
    console: [],
    crumbs: [],
    trail: [],
    connection: reads.connection,
  });
}

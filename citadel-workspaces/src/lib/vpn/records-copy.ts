/** The words of connection records (docs/plans/vpn/20-connection-records-in-use.md), one copy each. */
import type { VpnRecordsChoice } from 'citadel-internal-service-wasm-client';

const inDays = (days: number): string => `${days} ${days === 1 ? 'day' : 'days'}`;

export const RECORDS_COPY = {
  counts: 'Keeps only how much data you use each day',
  connections: (days: number): string => `Keeps a record of where you connect, for ${inDays(days)}`,
  offForYou: 'Records are off for you.',
  onForYou: 'Records are on for you.',
  title: 'Connection records',
  why: 'A server can keep a record of where you connect: the time, the address and port, and how much data passed. Never what you sent. Each server has its own setting, and yours comes first.',
  waiting: (server: string): string => `Waiting for ${server} to confirm.`,
  nothingSent: 'Nothing is sent until it does.',
  recording: (days: number): string => `Recording where you connect · kept ${inDays(days)}`,
  nowKeeps: (server: string, days: number): string => `${server} now keeps a record of where you connect, for ${inDays(days)}.`,
  nowKeepsMore: (server: string): string => `${server} now keeps a record of where you connect.`,
  couldNotWrite: (server: string): string => `${server} couldn't write its connection records, so it ended your connection.`,
  notAgreed: (days: number): string => `This server would keep a record of where you connect, for ${inDays(days)}. Agree to that first.`,
  consentTitle: (server: string): string => `${server} keeps a record of where you connect.`,
  consent: (server: string, days: number): string =>
    `For each connection it records the time, the address and port you connected to, and how much data passed. It does not record what you sent. The record stays with whoever runs ${server}, for ${inDays(days)}. Citadel does not hold it.`,
  goOnWith: (server: string): string => `Use ${server}`,
  offForMe: 'Turn records off for me',
  keepUsing: 'Keep using it',
} as const;

export const CHOICE_COPY: Readonly<Record<VpnRecordsChoice, string>> = {
  ServerSetting: "Each server's setting",
  On: 'On for me',
  Off: 'Off for me',
};

/** What an admin reads of a server: whoever uses it, unless they chose for themselves. */
export const KEEPS_COPY = {
  counts: 'By default, keeps only how much data each member uses each day',
  connections: (days: number): string => `By default, keeps a record of where members connect, for ${inDays(days)}`,
} as const;

/** Whoever runs a server decides whether it keeps records: a lender for their own, an admin for the workspace's. */
export const KEEP_COPY = {
  title: 'Keep connection records',
  off: 'Only how much data each person uses each day is kept.',
  on: 'For each connection, this computer keeps who made it, the time, the address and port, and how much data passed. Never what was sent.',
  theirChoice: 'People can choose for themselves, and their choice comes first.',
  days: { label: 'Keep for', unit: 'days' },
  mostMb: { label: 'Use at most', unit: 'MB' },
  save: 'Save days and size',
  askTitle: 'Keep records about the people who use your connection?',
  ask: 'They are told, and must agree first. The records stay on this computer, and you are responsible for them. Some countries have rules for this.',
  agree: 'Keep records',
  turnedOff: (days: number): string => `No new records are kept. Older ones are deleted after ${inDays(days)}.`,
  workspace: "This is the default for the workspace's VPN servers. A server with its own setting keeps that. Each server states how many days it keeps records.",
  notSaved: 'The change was not saved',
} as const;

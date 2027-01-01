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

/**
 * Where the page records that an installed agent answered on this browser (idb-hash-store.ts). The
 * one place it is written; the integration specs, which cannot compile the app's sources, read it
 * from here too, to play a browser that never saw one (answered-record.d.mts).
 */
export const ANSWERED_RECORD = Object.freeze({ db: 'citadel-loopback-wt', store: 'hashes', key: 'installed-agent-answered' });

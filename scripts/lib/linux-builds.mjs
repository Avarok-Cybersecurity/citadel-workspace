/**
 * The committed modules whose bytes are the Linux x86_64 build of their source: which they are, who
 * compares them, and what every other system is told instead.
 *
 * Their recipes repeat byte for byte on one host platform, not across them: cargo's metadata hash
 * takes the host, so a Mac build of the same source with the same compiler lays the binary out
 * differently. So one job, always on Linux, builds and compares; a hook elsewhere names that job.
 */
export const ENGINE = { what: 'engine', job: 'ui-browser-gates', artifact: 'cdoc-engine-vendored' };
export const CODEC = { what: 'codec', job: 'workspace-codec-bytes', artifact: 'workspace-codec-vendored' };

/** Preflight's reason for leaving the byte comparison out: one line, on every system. */
export const comparedInCi = ({ what, job }) => `the committed ${what} is the Linux x86_64 build, which validate's ${job} job builds and compares`;

/** Whether `host` (process, or a stand-in) builds the bytes that are committed. */
export const buildsTheCommittedBytes = ({ platform, arch }) => platform === 'linux' && arch === 'x64';

/** Why `host` cannot stand in for that job, and where the files to commit come from. */
export const otherHost = ({ what, job, artifact }, { platform, arch }) =>
  `the committed ${what} is the Linux x86_64 build, and ${platform} ${arch} builds other bytes from the same source. ` +
  `CI judges it; when the source moved, commit the '${artifact}' artifact of validate's ${job} job.`;

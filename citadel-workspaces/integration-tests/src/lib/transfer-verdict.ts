/**
 * Whether files sent in chat actually arrived whole: the verdict of test:file-transfer.
 *
 * The spec used to pass while checking nothing. It sent a container path the agent refuses
 * ("SendFile source must be a file chosen through this session's file picker") and printed
 * that refusal as "REAL PROTOCOL WORKS: PASS"; it read the received bytes through a function
 * that does not exist and called the content check "secondary"; and the sidebar check that
 * failed was not part of the verdict either. So the verdict lives here, pure, where a unit
 * test can show each of those cases fails it.
 */

/** What the sender's agent said about a send. A refusal is never a send. */
export type SendAnswer = { readonly taken: true } | { readonly taken: false; readonly reason: string };

/** One file, from the sender's send to the bytes the receiver downloaded. */
export interface FileOutcome {
  readonly name: string;
  readonly sentBytes: Uint8Array;
  readonly send: SendAnswer;
  /** The receiver's bubble offered it with an Accept button. */
  readonly offered: boolean;
  /** The receiver's bubble reached `complete` after Accept. */
  readonly completed: boolean;
  /** What the receiver's browser downloaded from the bubble; null when nothing downloaded. */
  readonly receivedBytes: Uint8Array | null;
}

export interface TransferVerdict {
  readonly passed: boolean;
  /** One sentence per thing that did not hold; empty exactly when `passed`. */
  readonly failures: readonly string[];
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i: number = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

function fileFailures(file: FileOutcome): string[] {
  if (!file.send.taken) return [`${file.name}: the send was refused: ${file.send.reason}`];
  if (!file.offered) return [`${file.name}: the receiver was never offered it`];
  if (!file.completed) return [`${file.name}: accepted, but the transfer never completed`];
  if (file.receivedBytes === null) return [`${file.name}: completed, but the receiver could not download it`];
  if (!bytesEqual(file.receivedBytes, file.sentBytes)) {
    return [`${file.name}: received ${file.receivedBytes.length} bytes that differ from the ${file.sentBytes.length} sent`];
  }
  return [];
}

/**
 * Every file must arrive whole, and the receiver's FILES list must show exactly those files,
 * newest first. `files` is in send order; `sidebar` is the list as displayed.
 */
export function judgeFileTransfers(files: readonly FileOutcome[], sidebar: readonly string[]): TransferVerdict {
  const failures: string[] = files.flatMap(fileFailures);
  if (files.length === 0) failures.push('no file was sent, so nothing was checked');
  const expected: string[] = files.map((f: FileOutcome): string => f.name).reverse();
  if (sidebar.length !== expected.length || sidebar.some((name: string, i: number): boolean => name !== expected[i])) {
    failures.push(`the FILES list shows [${sidebar.join(', ')}], expected [${expected.join(', ')}]`);
  }
  return { passed: failures.length === 0, failures };
}

/**
 * The refusal in one frame the agent sent the page, if it is one. The agent socket carries
 * JSON (`{"SendFileRequestFailure":{"cid":…,"message":"…",…}}`); the reason is its `message`.
 */
export function sendRefusalIn(frame: string): string | null {
  if (!frame.includes('"SendFileRequestFailure"')) return null;
  try {
    const parsed: unknown = JSON.parse(frame);
    const failure: unknown = typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>).SendFileRequestFailure
      : undefined;
    const message: unknown = typeof failure === 'object' && failure !== null
      ? (failure as Record<string, unknown>).message
      : undefined;
    return typeof message === 'string' ? message : 'SendFileRequestFailure without a message';
  } catch {
    return 'SendFileRequestFailure in a frame that is not JSON';
  }
}

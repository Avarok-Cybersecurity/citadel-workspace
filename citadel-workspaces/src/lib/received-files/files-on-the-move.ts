/**
 * Reading a received file while this browser's files are being moved to the installed agent: for
 * those moments the agent has the account and not yet the file. The reader waits rather than tell
 * the person about a move they did not ask for and cannot see.
 */
const ASK_AGAIN_MS: number = 500;
/** Past this the move is a long one, and the agent's own words say where the file is. */
const WAIT_AT_MOST_MS: number = 20_000;

export interface FilesOnTheMove {
  readonly moving: () => boolean;
  readonly set: (moving: boolean) => void;
}

function filesMove(): FilesOnTheMove {
  let now: boolean = false;
  return { moving: (): boolean => now, set: (moving: boolean): void => { now = moving; } };
}

export const filesOnTheMove: FilesOnTheMove = filesMove();

/** Of a request that says by failing that the file is not there: none of its answers does. */
export const never = (): boolean => false;

/**
 * `read`, asked again while `moving` if it fails or its answer says the file is `elsewhere`: the
 * last refusal is the answer once the move is over.
 */
export async function readThroughAMove<T>(
  read: () => Promise<T>, elsewhere: (answer: T) => boolean, moving: () => boolean, wait: (ms: number) => Promise<void>,
): Promise<T> {
  for (let waited: number = 0; ; waited += ASK_AGAIN_MS) {
    const mayArrive: boolean = moving() && waited < WAIT_AT_MOST_MS;
    try {
      const answer: T = await read();
      if (!mayArrive || !elsewhere(answer)) return answer;
    } catch (error: unknown) {
      if (!mayArrive) throw error;
    }
    await wait(ASK_AGAIN_MS);
  }
}

const pause = (ms: number): Promise<void> => new Promise((done: () => void): void => { window.setTimeout(done, ms); });

export const whileFilesMove = <T>(read: () => Promise<T>, elsewhere: (answer: T) => boolean): Promise<T> =>
  readThroughAMove(read, elsewhere, filesOnTheMove.moving, pause);

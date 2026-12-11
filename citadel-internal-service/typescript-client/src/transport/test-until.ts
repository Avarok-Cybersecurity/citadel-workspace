/** For the tests here: waits for what a message crossing a MessageChannel brings about. */

// Test bound (PCND): far past a loaded runner's worst stall, and only a failing test reaches it.
const DEADLINE_MS = 10_000;

export async function until(what: string, holds: () => boolean): Promise<void> {
    for (const end = Date.now() + DEADLINE_MS; !holds();) {
        if (Date.now() > end) throw new Error(`${what}: did not happen within ${DEADLINE_MS} ms`);
        await new Promise((r) => setTimeout(r, 2));
    }
}

/**
 * How a "who is in which window" message is told from a document's own awareness record. Both travel
 * as `DocumentsRequest::Awareness` on a place, whose bytes the server relays unread; a document's
 * begins with its own three letters, and this one's with these and the version it is written in.
 */
export const PEOPLE_VERSION: number = 1;
export const PEOPLE_MARK: readonly number[] = [0x43, 0x57, 0x50, PEOPLE_VERSION];
const LETTERS: number = 3;

/** Whether it is one of ours, in this version or a later one. */
export const isPeopleMessage = (payload: Uint8Array): boolean => payload.byteLength >= PEOPLE_MARK.length && PEOPLE_MARK.slice(0, LETTERS).every((byte: number, i: number): boolean => payload[i] === byte);

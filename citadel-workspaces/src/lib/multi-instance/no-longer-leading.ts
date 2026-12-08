/**
 * A request this tab took on as leader reached its turn after the tab stopped leading (it gave
 * leadership up, as held-store.ts does when another tab's agent holds the store). Nothing was
 * sent: the leader outbound handler leaves it unacked, so its sender's outbound queue sends it
 * to the next leader instead of failing it.
 */
export class NoLongerLeadingError extends Error {
  constructor() {
    super('this tab stopped leading before the request was sent');
    this.name = 'NoLongerLeadingError';
  }
}

/** The other person of a 1:1 chat: who it is with, and how their name and colour are shown. */
export interface ChatPeer {
  readonly cid: bigint;
  readonly name: string;
  /** Picks their colour, as the avatar's. */
  readonly username: string;
}

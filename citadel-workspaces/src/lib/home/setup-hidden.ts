/**
 * A person's choice to hide the setup list on Home, for good. Kept per account -- the server the
 * account lives on and its CID, as the other per-account records of this browser are keyed
 * (recovery/phrase-unchecked.ts) -- so hiding it as one account hides it for nobody else.
 *
 * The rule is pure over a port; setup-hidden-device.ts binds the port to the browser's store.
 */
export interface SetupAccount {
  /** The server the account lives on. */
  readonly tenant: string;
  readonly cid: bigint;
}

export interface SetupHiddenPort {
  readonly read: (key: string) => Promise<unknown>;
  /** Records the choice under `key`. */
  readonly write: (key: string) => Promise<void>;
}

export interface SetupListChoice {
  readonly isHidden: (account: SetupAccount) => Promise<boolean>;
  readonly hide: (account: SetupAccount) => Promise<void>;
}

const keyOf = (account: SetupAccount): string => `home-setup-hidden/${encodeURIComponent(account.tenant)}/${account.cid.toString()}`;

export function setupListChoiceOver(port: SetupHiddenPort): SetupListChoice {
  return {
    isHidden: async (account: SetupAccount): Promise<boolean> => {
      const stored: unknown = await port.read(keyOf(account));
      if (stored === undefined) return false;
      if (stored !== true) throw new Error('the record of a hidden setup list is not in the shape this client writes');
      return true;
    },
    hide: (account: SetupAccount): Promise<void> => port.write(keyOf(account)),
  };
}

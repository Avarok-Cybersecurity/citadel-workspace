/** Lets the remove-account scenario's in-memory agent answer RemoveLocalAccount, for checks-remove-account.mjs. */
interface Window {
  __letTheAgentAnswer: () => void;
}

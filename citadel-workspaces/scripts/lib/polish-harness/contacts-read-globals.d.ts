/** Lets the agent of the `…-before-contacts` scenarios answer with the contacts, for checks-direct-chat.mjs. */
interface Window {
  __contactsAnswer?: () => void;
}

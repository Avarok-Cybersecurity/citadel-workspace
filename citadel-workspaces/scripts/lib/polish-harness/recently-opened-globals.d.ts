/** What the recently-opened scenarios asked a chat to open, put on the page for checks-recently-opened.mjs. */
interface Window {
  chatOpenAsked: { conversationKey: string; kind: string; id: string; title: string }[];
}

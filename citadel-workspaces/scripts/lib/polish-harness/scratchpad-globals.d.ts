/** Set when a Scratchpad scenario's request card opens Requests, for checks-app-requests.mjs to read. */
interface Window {
  __openedRequests: boolean | undefined;
}

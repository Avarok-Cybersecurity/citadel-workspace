/** Handles the Calendar scenarios put on the page so their checks (checks-calendar-*.mjs) read the store through the shipped codecs. */
interface Window {
  __calendarKeys?: () => string[];
  __calendarEvent?: (key: string) => unknown;
  __calendarRead?: (codec: string, key: string) => unknown;
  __calendarTeam?: (codec: string, key: string) => unknown;
  /** The scopes the marketplace's fake kernel installed the Calendar at (scenarios-calendar-install.jsx). */
  __installs?: () => unknown[];
  /** How many installs the chat scenarios' runtime has bound now, and at most at once (scenarios-calendar-chat.jsx). */
  __bindings?: () => { open: number; most: number };
}

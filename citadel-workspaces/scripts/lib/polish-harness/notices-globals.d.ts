/** What the notice scenarios' stand-in for the browser's prompt records, for checks-notices.mjs to read. */
interface Window {
  /** One entry per time the page asked: whether the click that asked was still the person's. */
  __asked: boolean[];
  /** What the stand-in prompt answers; "granted" when a check sets nothing. */
  __promptAnswer?: NotificationPermission;
}

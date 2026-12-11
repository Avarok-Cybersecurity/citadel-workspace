/**
 * How one setting is laid out, for every section of the Settings page: the name and what it does on
 * the left, its control on the right, a hairline above (styles/settings-page.css). One place, so a
 * row added tomorrow reads like the rest.
 */

/** A name, a sentence and one control beside them. */
export const SETTING_ROW: string = 'setting-row flex items-center justify-between gap-[16px]';

/** A setting that needs more than a line: its parts stack. */
export const SETTING_BLOCK: string = 'setting-row space-y-2';

/** The small heading over a group of rows. */
export const SETTING_GROUP_HEADING: string = 'setting-group-heading';

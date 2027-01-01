/** A time of day wherever the desktop writes one, in the reader's own format. Pure. */
export const timeOfDay = (at: number, locale?: string): string => new Date(at).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });

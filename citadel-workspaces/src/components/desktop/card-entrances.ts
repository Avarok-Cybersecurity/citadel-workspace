/**
 * Where a card that was just asked for grows from: a box on the page, or null for the place its own
 * icon is in. One that is not here stood on the desktop already, and is simply there.
 */
export const cardEntrances: Map<string, DOMRect | null> = new Map();
/** Two desktops can each have a file of one name. */
export const entranceOf = (desk: string, key: string): string => `${desk}\n${key}`;

// What the Library holds. Only types: nothing here is in the JavaScript that runs.

/** A report is read, an app is used. */
export type ItemType = 'report' | 'app';
/** Where the numbers of an item come from, worked out by dataOf (cockpit-core/items.ts) and never stored:
 *  live = asked from the source while it is open · scheduled = refreshed by Dixi · manual = when a person refreshes or uploads it ·
 *  none = it has no numbers of its own, so nothing about their age applies. */
export type DataKind = 'live' | 'scheduled' | 'manual' | 'none';

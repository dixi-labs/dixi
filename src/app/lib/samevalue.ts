// lib/samevalue.ts — «Miền Bắc» can be stored in two ways that look the same: ề as one character, or as e and two marks. Excel,
// a Mac and some databases write the second. Row-level security compares values, so without this a person whose row is written one
// way sees no data of a report written the other way.
//
// Only letters that Unicode calls equal are joined. Upper and lower case, spaces and letters without accents stay different: two
// values that a person can tell apart never become one.

/** The one way Dixi keeps and compares a value of row-level security. */
const same = (v: unknown) => String(v).normalize('NFC');
/** The same for a list, each value once. */
const sameAll = (vs: any[]): string[] => [...new Set(vs.map(same))];
/** Every way a database may have stored a value: for an IN (…) that the database compares letter by letter. */
const writings = (v: any): any[] => (typeof v === 'string' ? [...new Set([v, v.normalize('NFC'), v.normalize('NFD')])] : [v]);

export { same, sameAll, writings };

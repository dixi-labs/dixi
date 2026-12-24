// Who may see what. The names below are the ones written in the ledgers, so they stay as they are.
import type { Dict } from './core.js';

/** The values of ONE dimension a person may see. null = every value · [] = none. The two must never be mixed up. */
export type Values = string[] | null;
/** A person's row-level scope on a report. null = every row · a list = the report has one dimension · an object = several
 *  dimensions, { <name in lower case>: Values }. One empty list = no row at all. */
export type Scope = Values | Dict<Values>;
/** A scope in the form a kept period was split by. undefined = that period cannot be filtered this way: refuse, never show all. */
export type FittedScope = Scope | undefined;

/** Roles on a report: xem = Viewer · sua = Editor · chu = Report owner. '' = no access. */
export type Role = 'xem' | 'sua' | 'chu';
/** One row of a report's access list. kieu: nguoi = a person (id = e-mail) · nhom = a group (id) · all = everyone who signs in. */
export interface Grant { kieu: 'nguoi' | 'nhom' | 'all'; id: string; vai: Role; den?: string; luc?: number; boi?: string }

/** One value a person gets in one dimension, and why. value: '*' = all · null = a row above with nothing below it. */
export interface ScopeGrant { value: string | null; via: string; source: string; until: string; report: string; from: { dimension: string; value: string } | null }
/** One dimension of a person's scope, with the rows that led to it. free = not limited by it, although no row says so. */
export interface DimScope { name: string; key: string; grants: ScopeGrant[]; values: Values; free?: boolean }

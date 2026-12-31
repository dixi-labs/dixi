// The words of query/ and viz/, the code that runs on the server, in the browser and inside a report: a formula, a question to a
// source, a field of a model, a view on the canvas of Explore, and what a chart is drawn from. Only types: nothing here runs.
import type { Dict } from './core.js';

/* ── formulas (query/engine.ts) ─────────────────────────────────────────────────────────────── */
/** What a value can be. «any» on purpose: a source answers with text, numbers, dates and nothing, often mixed in one column. */
export type Value = any;
export type ValueType = 'number' | 'string' | 'date' | 'boolean';
/** A formula as a tree. `t` says which kind of node it is. */
export type Ast =
  | { t: 'num'; v: number; /** The parameter this number is the value of. */ p?: string } | { t: 'str'; v: string } | { t: 'date'; v: string } | { t: 'bool'; v: boolean }
  | { t: 'col'; col: string; type?: string }
  | { t: 'calc'; name: string; ast: Ast }
  | Aggregate
  | { t: 'neg'; a: Ast } | { t: 'not'; a: Ast } | { t: 'fn'; fn: string; a: Ast; n?: number | null }
  | { t: 'op' | 'cmp'; op: string; a: Ast; b: Ast } | { t: 'and' | 'or'; a: Ast; b: Ast }
  | { t: 'in'; a: Ast; list: Ast[] }
  | { t: 'if'; cases: { c: Ast; v: Ast }[]; e: Ast | null }
  | { t: 'call'; fn: string; args: Ast[] };
/** SUM of a column (`col`), of a formula per row (`row`), of totals (`each`), or COUNT of rows (none of them). */
/** w, of: only in a formula rewritten on the parts of a report's data (query/engine.ts, reaggregate). */
/** each: a total of totals, AVG(PER([Customer ID], SUM([Revenue]))): a is worked out for every value of the fields in by, then fn on those. */
export interface Aggregate { t: 'agg'; fn: string; col?: string; row?: Ast; each?: { by: Ast[]; a: Ast }; w?: string; of?: { sum: string; n: string } }
/** What a formula gives, and on which level: one value per row, one per group, or '' for constants only. */
export interface AstInfo { level: '' | 'row' | 'agg'; type: ValueType }
/** What a [Name] in a formula stands for. */
export type Named = { kind: 'col'; name: string; label?: string; type: string } | { kind: 'calc'; name: string; ast: Ast };
export type Resolver = (name: string) => Named | null | undefined;
export interface Signature { a: string[]; r: string; more?: string }

/** A field made by choosing: groups of values, or ranges of a number. */
export interface GroupDef { kind: 'group'; col: string; groups: { name: string; values: string[] }[]; other: string | null; rest?: string[] }
export interface BinsDef { kind: 'bins'; col: string; size: number; start: number; edges?: number[] }
export type FieldDef = GroupDef | BinsDef;

/** What a running total of a measure is made of: the parts to add up and the formula on them; none = it has no meaning. */
export interface RunPart { name: string; fn: string; col: string | null; row?: Ast }
export interface RunParts { none?: true; ast?: Ast; parts?: RunPart[] }

/* ── a question to a source ─────────────────────────────────────────────────────────────────── */
/** A period of a date: year, quarter, month, week, day; or a part that comes round again: weekday, moy, hour. */
export type Level = string;
/** An ISO day («2026-07-14»), or nothing: the window is open on that side. */
export type Day = any;
/** A measure next to another period, and a measure over a stretch of time (query/timecalc.ts). */
export interface Compare { to: string; show?: string; [more: string]: any }
export interface Over { [more: string]: any }
export interface Dim { col: string; level?: Level; [more: string]: any }
export interface Measure { col?: string; fn?: string; calc?: string; expr?: string; ast?: Ast; fact?: string; cmp?: Compare; over?: Over; [more: string]: any }
export interface Filter { col: string; op: string; level?: Level; values?: Value[]; value?: Value; rel?: string; n?: number; dir?: string; by?: Measure; from?: string; to?: string; def?: Calc; [more: string]: any }
export interface Having { m: number; min?: number | null; max?: number | null }
export interface Calc { name: string; expr: string; def?: FieldDef; format?: string; /** A number the reader moves (viz/params.ts); in a question to a source only a sign that it is one. */ param?: any; [more: string]: any }
/** The range of a parameter, and the value «back to start» returns to. */
export interface ParamDef { min: number; max: number; step: number; start: number }
/** One that depends on a parameter, as a report works it out again from its rows (query/grain.ts). */
export interface Made { name: string; ast: Ast }
export interface Spec { dims: Dim[]; measures: Measure[]; filters: Filter[]; having?: Having[]; calcs?: Calc[]; cohort?: Cohort; [more: string]: any }
/** Who comes back (query/cohort.ts): the field that says who, the date, and the period. The dims of such a question are the first period and the period. */
export interface Cohort { id: string; date: string; level: string }
/** One cell of its answer; lo, hi = the first period of all and the last one with data. */
export interface CohortCell { first: Value; at: Value; v: number | null; lo: Value; hi: Value }
/** What a view says about its cohorts: the fields it found, or why there are none; numbers instead of shares; curves instead of a table. */
export interface CohortView { why?: string; level?: string; name?: string; m?: VizPill; zero?: boolean; num?: boolean; curve?: boolean }
/** One row of data, by column name; and one row of an answer: the dimensions, then the measures. */
export type Row = Dict<Value>;
export type AnswerRow = Value[];
/** The rows of an answer; what else the server says about them travels on the same array. */
export type Answer = AnswerRow[] & { look?: Dict; note?: string };

/* ── a model, as a view reads it (viz/view.ts) ──────────────────────────────────────────────── */
/** How the values of a field stand: a list of them, or a rule such as { by: column }. */
export type Order = any;
export type Colors = any;
export interface Field {
  key: string; label: string; /** m = measure, d = dimension, p = a parameter: only for formulas, never on a shelf. */ role: 'm' | 'd' | 'p'; type: string; fmt: string;
  col?: string; expr?: string; def?: FieldDef; calcName?: string; agg?: string; desc?: string; time?: any; table?: string; fact?: string;
  /** Number of rows, and of which table. */
  rows?: boolean; of?: string;
  /** Worked out per row; ranges of a number. */
  row?: boolean; bin?: BinsDef;
  local?: boolean; proposed?: boolean; param?: ParamDef;
  drill?: string; parent?: string; order?: Order; colors?: Colors; ordered?: boolean;
}
/** The fields of a model by key: c:<column> · k:<approved> · p:<proposed> · l:<local> · #rows. */
export type Fields = Dict<Field>;

/* ── a view on the canvas ───────────────────────────────────────────────────────────────────── */
export type Shelf = 'cols' | 'rows' | 'filters' | 'color' | 'size' | 'label' | 'detail' | 'tooltip';
/** A field on a shelf, and what the person chose for it there. */
export interface Pill {
  id: string; f: string; agg?: string; level?: Level; calc?: string; sort?: string; cmp?: Compare; over?: Over; bin?: any;
  /** On the Filters shelf. */
  vals?: Value[]; mode?: string; rel?: string; contains?: string; min?: number | null; max?: number | null; top?: { n: number; dir: string; by: string };
}
/** What the Analytics tab adds: average, median, trend, control limits, a target (`v`). */
export interface Analytic { t: string; v?: any; /** Of a forecast: how many periods, and how likely its range holds the value. */ n?: number; p?: number; /** Of a trend: 'exp' = constant growth; the range of the line; one line per colour. */ fit?: string; band?: boolean; by?: boolean }
/** The next periods of a line (viz/forecast.ts), or why there are none. way: the method; off, plain: how far it and the simplest forecast
 *  were off on the last `tested` periods; sum: all periods together. */
export interface Forecast {
  n: number; why?: 'few'; need?: number; v?: number[]; lo?: number[]; hi?: number[]; sum?: { v: number; lo: number; hi: number }; share?: number; way?: string; tested?: number; off?: number; plain?: number;
}
/** The complete periods of an axis (places from … to) and the days on which the forecast ones begin. */
export interface ForecastAxis { why?: string; from?: number; to?: number; days?: string[]; unit?: string }
/** A line through points (viz/trend.ts), or why there is none: few points, values that are not above 0, one x only. */
export interface Fit {
  n: number; why?: 'few' | 'positive' | 'same'; exp?: boolean; flat?: boolean; a?: number; b?: number; lo?: number; hi?: number; r?: number; r2?: number; p?: number; serial?: boolean;
  at?: (x: number) => number; band?: (x: number) => number[];
}
/** The places of an axis as numbers, what one step of them is called, and whether they are periods. */
export interface TrendX { why?: string; x?: (number | null)[]; unit?: string; time?: boolean }
export interface ViewState {
  sh: Record<Shelf, Pill[]>; mark: string; labels: boolean; fit: string; totals: boolean; an: Analytic[]; locals: Calc[]; map?: string; kpi?: KpiState;
  [more: string]: any;
}
/** What stands next to a big number: the same number of last year or of the period before, and its line over time.
 *  date: the field of the line (none: the date the view filters on); down: fields of which less is better. */
export interface KpiState { cmp?: string; line?: boolean; date?: string; down?: Dict }
/** The same, ready to be drawn: down by pill; why = the comparison is asked for and cannot be made; note = what was compared. */
export interface KpiView { cmp?: string; line?: boolean; level?: string; down: Dict; why?: string; note?: string }
/** A question, and where the value of each pill sits in a row of the answer (di, mi; pi: the parts of running totals). */
export interface Plan { spec: Spec; di: Dict<number>; mi: Dict<number>; pi: Dict<Dict<number>> }
export interface Plans { cohort?: boolean; type: string; use: Pill[]; plan: Plan; plan2: Plan | null; colP: Pill[] | null; /** The level of the line of a big number; why there is no comparison. */ kpi?: { level?: string; why?: string } }

/* ── what a chart is drawn from (viz/viz.ts) ────────────────────────────────────────────────── */
/** One group of the answer: values and measures by pill; c = results of table calculations, parts = see RunParts. */
export interface Group {
  v: Dict<Value>; m: Dict<number | null>; c?: Dict<number | null>; n?: number; parts?: Dict<Dict<number | null>>;
  /** Lines the drawing adds to the tooltip; the groups an inner slice of a sunburst stands for. */
  tip?: [string, string][]; part?: Group[]; co?: CohortCell;
}
/** A pill, ready to be drawn. */
export interface VizPill {
  id: string; kind: 'm' | 'd'; label: string; f?: string; said?: string; level?: Level; fmt?: string; calc?: string; sort?: string; run?: RunParts;
  bin?: BinsDef; order?: Order; colors?: Colors; adds?: boolean; change?: boolean; carry?: boolean; seq?: boolean;
  /** How its numbers are written, when the format of the chart says so (viz/style.ts). */ st?: Dict;
}
export type Shelves = Record<Exclude<Shelf, 'filters'>, VizPill[]>;
/** An area of a filled map: its name and its polygons, each a list of rings [x, y, x, y, …]. */
export interface MapArea { n: string; p: number[][][]; twin?: boolean }
export interface Shapes { name?: string; areas?: MapArea[]; error?: string }
/** The columns totals of a table, by column. */
export interface Grand { m: Dict<number | null>; byCol?: Dict<Dict<number | null>> }
/** A date filter that may cut a period in two (viz/marks.ts, cutBy). */
export interface Cut { from?: string | null; to?: string | null; level?: Level; vals?: Dict<number>; out?: boolean; top?: boolean }
export interface ViewModel {
  shelves: Shelves; groups: Group[]; mark: string; labels?: boolean; fit?: string; totals?: boolean; analytics?: Analytic[];
  grand?: Grand | null; today?: string; cuts?: Cut[]; shapes?: Shapes | null; width?: number; height?: number; minPanel?: number; domains?: Dict<Value[]>; cohort?: CohortView | null; kpi?: KpiView | null;
  /** How a person formatted the chart: block.style of a dashboard (viz/style.ts). Without it a drawing is as it always was. */ style?: Dict;
  /** The colors of the theme of its dashboard (skin in viz/style.ts); without them the drawings have their own. */ pal?: string[] | null;
}
/** What a drawing works with: the view, the marks handed out so far, and the colour of a value. */
export interface DrawContext {
  vm: ViewModel; ms: VizPill[]; marks: Group[]; nMarks: number; legend?: string; noRun?: boolean;
  val: (g: Group, p: VizPill) => any; mark: (g: Group) => number; color: (v: Value) => string;
  /** The part of the format this drawing takes ({} = none); the color of a value of a field, given the automatic one; the color of a mark
   *  where no measure gives it; is this mark the highlighted one. */
  /** The colors one after the other, and the scale of a number from pale to the first of them. */ pal: string[]; seq: (v: number, lo: number, hi: number) => string;
  st: Dict; tint: (p: VizPill | undefined, v: Value, auto: string) => string; hue: (g: Group) => string; hot: (g: Group) => boolean;
}
export interface Drawing { html: string; label: string }
/** One place on the axis of categories. */
export interface Category { k: string; vals: Value[]; tot: number }
/** fine: it starts where the data does, so its marks may need more decimals than others to differ. */
export interface Axis { lo: number; hi: number; ticks: number[]; fine?: boolean }

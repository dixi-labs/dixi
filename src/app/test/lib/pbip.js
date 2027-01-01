// A Power BI project of Harbor Lane Market (not a real company) as Power BI Desktop saves it: { path: text }.
'use strict';
const J = (o) => JSON.stringify(o);
const col = (t, p) => ({ Column: { Expression: { SourceRef: { Entity: t } }, Property: p } });
const mea = (t, p) => ({ Measure: { Expression: { SourceRef: { Entity: t } }, Property: p } });
const visual = (type, roles, more = {}) => J({ name: 'v', position: { x: 0, y: 0 }, visual: { visualType: type, query: { queryState: Object.fromEntries(Object.entries(roles).map(([r, f]) => [r, { projections: f.map((field) => ({ field })) }])) }, visualContainerObjects: more.title ? { title: [{ properties: { text: { expr: { Literal: { Value: `'${more.title}'` } } } } }] } : undefined }, filterConfig: more.filters ? { filters: more.filters } : undefined });
const TABLES = {
  Sales: `/// One row per receipt line
table Sales
	lineageTag: 1

	/// What the shops sold
	measure Revenue = SUM(Sales[Amount])
		formatString: #,0
		lineageTag: 2

	measure 'Revenue last year' = CALCULATE([Revenue], SAMEPERIODLASTYEAR('Calendar'[Date]))

	measure 'North share' =
			VAR n = CALCULATE([Revenue], Store[Region] = "Secret North")
			RETURN DIVIDE(n, [Revenue])
		formatString: 0.0%

	measure 'Share of all' = DIVIDE([Revenue], CALCULATE([Revenue], ALL(Store)))

	measure 'Nobody uses me' = RANKX(ALL(Store), [Revenue])

	column Amount
		dataType: double
		sourceColumn: Amount

	column 'Store id'
		dataType: int64
		sourceColumn: StoreId

	column Date
		dataType: dateTime

	partition Sales = m
		mode: import
		source =
				let
				    Source = Sql.Database("sql.harborlane.example", "retail", [Query="select * from dbo.sales where region <> 'Hidden value'"]),
				    Kept = Table.SelectRows(Source, each [Amount] > 0)
				in
				    Kept

	annotation PBI_ResultType = Table
`,
  Store: `table Store

	column 'Store id'
		dataType: int64

	column Region
		dataType: string

	column Label = Store[Region] & " shop"
		dataType: string

	partition Store = m
		mode: import
		source = let Source = Table.FromRows(Json.Document(Binary.Decompress(Binary.FromText("${'i45WTYPEDROWS'.repeat(40)}", BinaryEncoding.Base64), Compression.Deflate))) in Source
`,
  Calendar: `table Calendar

	column Date
		dataType: dateTime

	partition Calendar = calculated
		mode: import
		source = CALENDAR(DATE(2025,1,1), DATE(2026,12,31))
`,
};
/** reports: names of the reports · remote: the model is in the service. */
function project({ reports = ['Weekly sales'], remote = false } = {}) {
  const f = { 'Weekly sales.pbip': '{}', 'Model.SemanticModel/.pbi/cache.abf': 'ALL THE DATA', 'Model.SemanticModel/definition.pbism': '{}' };
  for (const [n, t] of Object.entries(TABLES)) f[`Model.SemanticModel/definition/tables/${n}.tmdl`] = t;
  f['Model.SemanticModel/definition/relationships.tmdl'] = "relationship a\n\tfromColumn: Sales.'Store id'\n\ttoColumn: Store.'Store id'\n\nrelationship b\n\tcrossFilteringBehavior: bothDirections\n\tfromColumn: Sales.Date\n\ttoColumn: Calendar.Date\n";
  f['Model.SemanticModel/definition/roles/North.tmdl'] = 'role North\n\tmodelPermission: read\n\n\ttablePermission Store = [Region] = "Secret region"\n';
  for (const r of reports) {
    const d = r + '.Report/', p = d + 'definition/pages/';
    f[d + 'definition.pbir'] = J({ version: '4.0', datasetReference: remote ? { byConnection: { connectionString: 'Data Source=powerbi://x' } } : { byPath: { path: '../Model.SemanticModel' } } });
    f[d + 'definition/report.json'] = J({ filterConfig: { filters: [{ field: col('Store', 'Region'), filter: { Where: [{ Condition: { In: { Values: [[{ Literal: { Value: "'Filtered value'" } }]] } } }] } }] } });
    f[p + 'pages.json'] = J({ pageOrder: ['one', 'two', 'three'] });
    f[p + 'one/page.json'] = J({ name: 'one', displayName: 'Overview' });
    f[p + 'one/visuals/a/visual.json'] = visual('cardVisual', { Data: [mea('Sales', 'Revenue'), mea('Sales', 'Revenue last year')] }, { title: 'Revenue' });
    f[p + 'one/visuals/b/visual.json'] = visual('clusteredColumnChart', { Category: [col('Store', 'Label')], Y: [mea('Sales', 'North share')] });
    f[p + 'one/visuals/c/visual.json'] = visual('textbox', {});
    f[p + 'two/page.json'] = J({ name: 'two', displayName: 'Store detail', visibility: 'HiddenInViewMode', pageBinding: { type: 'Drillthrough' } });
    f[p + 'two/visuals/a/visual.json'] = visual('keyDriversVisual', { Target: [mea('Sales', 'Revenue')] });
    f[p + 'three/page.json'] = J({ name: 'three', displayName: 'Old draft', visibility: 'HiddenInViewMode' });
    f[p + 'three/visuals/a/visual.json'] = visual('tableEx', { Values: [mea('Sales', 'Share of all')] });
  }
  return f;
}
/** The same report as older versions save it: one report.json with JSON inside texts, and model.bim. */
function older() {
  const query = (p) => J({ name: 'x', singleVisual: { visualType: 'lineChart', prototypeQuery: { From: [{ Name: 's', Entity: 'Sales', Type: 0 }], Select: [{ Measure: { Expression: { SourceRef: { Source: 's' } }, Property: p }, Name: 'Sales.' + p }] } } });
  return { 'Old.Report/definition.pbir': J({ version: '1.0', datasetReference: { byPath: { path: '../Old.SemanticModel' } } }),
    'Old.Report/report.json': J({ config: '{}', filters: '[]', sections: [{ name: 's1', displayName: 'Trend', ordinal: 0, config: '{}', filters: '[]', visualContainers: [{ config: query('Revenue'), filters: '[]' }] }] }),
    'Old.SemanticModel/model.bim': J({ compatibilityLevel: 1550, model: { tables: [{ name: 'Sales', columns: [{ name: 'Amount', dataType: 'double' }], measures: [{ name: 'Revenue', expression: ['SUMX(', ' Sales, Sales[Amount])'] }], partitions: [{ name: 'p', mode: 'import', source: { type: 'm', expression: ['let', ' Source = GoogleBigQuery.Database(){[Name="shop"]}[Data]', 'in Source'] } }] }] } }) };
}
module.exports = { project, older };

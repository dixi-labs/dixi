// Small files in the form dbt writes, for the fictional Harbor Lane Market. Written by hand from the documented format of the
// manifest (schema v12, dbt 1.8 and later): they were not produced by dbt.
// The adapter is the one of SQLite, because the tables Dixi keeps itself are the only source a test can query.
'use strict';
const P = 'harbor_shop';
const col = (name, description = '', data_type = null) => [name, { name, description, meta: {}, data_type, constraints: [], quote: null, tags: [] }];
const table = (name, o) => [`${o.type || 'model'}.${P}.${name}`, { resource_type: o.type || 'model', unique_id: `${o.type || 'model'}.${P}.${name}`, package_name: P, database: 'shop', schema: o.schema || 'main', name, alias: o.alias || name,
  description: o.description || '', columns: Object.fromEntries((o.columns || []).map((c) => col(...c))), config: { enabled: true, materialized: o.materialized || 'table' },
  raw_code: 'select SECRET_RAW from x', compiled_code: 'select SECRET_COMPILED from x', depends_on: { macros: [], nodes: [] } }];
const testOf = (id, kind, on, column, o = {}) => [`test.${P}.${id}`, { resource_type: 'test', name: id, unique_id: `test.${P}.${id}`, attached_node: on, column_name: column, compiled_code: 'select SECRET_TEST',
  test_metadata: { name: kind, namespace: o.namespace || null, kwargs: Object.assign({ column_name: column, model: '{{ get_where_subquery(ref(\'x\')) }}' }, o.kwargs) }, config: { enabled: true, severity: 'ERROR', where: o.where || null },
  depends_on: { macros: [], nodes: o.nodes || [on] } }];
const SALES = `model.${P}.fct_sales`, STORES = `model.${P}.dim_stores`;
const measure = (name, agg, expr, o) => Object.assign({ name, agg, expr: expr || null, description: null, label: null, create_metric: false, agg_params: null, non_additive_dimension: null, agg_time_dimension: null }, o);
const input = (name, o) => Object.assign({ name, filter: null, alias: null, offset_window: null, offset_to_grain: null }, o);
const metric = (name, type, type_params, o) => [`metric.${P}.${name}`, Object.assign({ name, resource_type: 'metric', unique_id: `metric.${P}.${name}`, label: name.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()), description: '', type, filter: null,
  type_params: Object.assign({ measure: null, input_measures: [], numerator: null, denominator: null, expr: null, window: null, grain_to_date: null, metrics: [], conversion_type_params: null, cumulative_type_params: null }, type_params), config: { enabled: true } }, o)];
const simple = (name, m, o, mo) => metric(name, 'simple', { measure: Object.assign({ name: m, filter: null, alias: null, join_to_timespine: false, fill_nulls_with: null }, mo) }, o);
const where = (s) => ({ where_filters: [{ where_sql_template: s }] });

/** A fresh copy each time: tests change it. */
function manifest() {
  return {
    metadata: { dbt_schema_version: 'https://schemas.getdbt.com/dbt/manifest/v12.json', dbt_version: '1.10.4', generated_at: '2026-12-20T04:10:00.000000Z', project_name: P, adapter_type: 'sqlite', env: { SECRET_ENV: 'x' } },
    nodes: Object.fromEntries([
      table('fct_sales', { alias: 'sales', description: 'One row per receipt line.\nLoaded every night.', columns: [['receipt_line', 'Number of the line'], ['store', 'Shop where the sale took place', 'varchar'], ['amount', 'Amount after returns, without tax', 'numeric(18,2)'], ['cost', 'Purchase cost'], ['customer', 'Phone number of the customer']] }),
      table('dim_stores', { alias: 'stores', description: 'One row per shop.', columns: [['store', 'Short name of the shop'], ['region', 'Sales region']] }),
      table('stg_sales', { materialized: 'ephemeral', description: 'Not a table' }),
      table('country_codes', { type: 'seed', description: 'Countries' }),
      testOf('unique_fct_sales_line', 'unique', SALES, 'receipt_line'), testOf('not_null_fct_sales_line', 'not_null', SALES, 'receipt_line'),
      testOf('unique_dim_stores_store', 'unique', STORES, 'store'),
      testOf('unique_sales_customer', 'unique', SALES, 'customer', { where: "store = 'S1'" }),
      testOf('relationships_sales_store', 'relationships', SALES, 'store', { kwargs: { to: "ref('dim_stores')", field: 'store' }, nodes: [STORES, SALES] }),
    ]),
    sources: { [`source.${P}.till.receipts`]: { resource_type: 'source', name: 'receipts', identifier: 'RECEIPTS_RAW', source_name: 'till', database: 'shop', schema: 'landing', description: 'As the tills send them', columns: {}, config: { enabled: true } } },
    semantic_models: { [`semantic_model.${P}.sales`]: { name: 'sales', model: "ref('fct_sales')", node_relation: { alias: 'sales', schema_name: 'main', database: 'shop', relation_name: '"shop"."main"."sales"' }, depends_on: { nodes: [SALES] },
      entities: [{ name: 'receipt_line', type: 'primary', expr: null }], dimensions: [{ name: 'shop', type: 'categorical', expr: 'store', label: 'Shop' }],
      measures: [measure('sales_amount', 'sum', 'amount'), measure('sales_cost', 'sum', 'cost'), measure('margin_amount', 'sum', 'amount - cost'), measure('customers', 'count_distinct', 'customer'), measure('lines', 'count', '1'),
        measure('big_lines', 'sum_boolean', 'amount > 100'), measure('median_amount', 'median', 'amount'), measure('stock_value', 'sum', 'cost', { non_additive_dimension: { name: 'sold_on', window_choice: 'max', window_groupings: [] } })] } },
    metrics: Object.fromEntries([
      metric('margin_pct', 'ratio', { numerator: input('margin'), denominator: input('net_sales') }, { description: 'Margin as a share of net sales' }),
      simple('net_sales', 'sales_amount', { label: 'Net sales', description: 'Sales after returns, without tax' }), simple('total_cost', 'sales_cost'), simple('margin', 'margin_amount'), simple('customers', 'customers'), simple('receipt_lines', 'lines'), simple('large_lines', 'big_lines'),
      metric('cost_share', 'derived', { expr: '100.0 * cost / nullif(net_sales, 0)', metrics: [input('total_cost', { alias: 'cost' }), input('net_sales')] }),
      simple('sales_north', 'sales_amount', { filter: where("{{ Dimension('receipt_line__region') }} = 'North'") }), simple('median_sale', 'median_amount'), simple('stock', 'stock_value'), simple('sales_filled', 'sales_amount', {}, { fill_nulls_with: 0 }),
      metric('growth', 'derived', { expr: 'net_sales - before', metrics: [input('net_sales'), input('net_sales', { alias: 'before', offset_window: { count: 1, granularity: 'month' } })] }),
      metric('running_sales', 'cumulative', { measure: { name: 'sales_amount' }, cumulative_type_params: { window: { count: 7, granularity: 'day' } } }), metric('visit_to_sale', 'conversion', { conversion_type_params: {} }),
      metric('north_share', 'ratio', { numerator: input('sales_north'), denominator: input('net_sales') }),
    ]),
    macros: { 'macro.dbt.x': { macro_sql: 'SECRET_MACRO' } }, docs: {}, parent_map: {}, child_map: {},
  };
}
const catalog = () => ({ metadata: {}, nodes: { [SALES]: { metadata: {}, columns: { AMOUNT: { type: 'NUMBER(18,2)', index: 1, name: 'AMOUNT' }, RECEIPT_LINE: { type: 'NUMBER(38,0)', index: 2, name: 'RECEIPT_LINE' }, STATUS: { type: 'TEXT', index: 3, name: 'STATUS' } } } }, sources: {} });
module.exports = { manifest, catalog, table, testOf, measure, metric, simple, input, where, SALES, STORES, P };

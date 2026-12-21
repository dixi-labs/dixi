-- KPI cards, sparklines and «Revenue vs last year»: monthly totals by region for the 24 months up to the report
-- month, so every month of the last 12 has its month a year earlier. 24 months x 3 regions = 72 rows.
SELECT month, region,
       SUM(revenue)   AS revenue,
       SUM(orders)    AS orders,
       SUM(shrinkage) AS shrinkage
FROM sample_sales
WHERE month >  date('{{month_start}}', '-24 months')
  AND month <= '{{month_start}}'
GROUP BY month, region
ORDER BY month, region

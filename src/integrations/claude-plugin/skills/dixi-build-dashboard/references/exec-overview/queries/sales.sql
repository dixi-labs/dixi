-- One query for the whole page: monthly totals by region, store and category for the 26 months up to the report month,
-- so every one of the last 13 months has its month a year earlier (while a month runs, the page compares the one before it).
SELECT month, region, store, category,
       SUM(revenue)   AS revenue,
       SUM(orders)    AS orders,
       SUM(shrinkage) AS shrinkage
FROM sample_sales
WHERE month >  date('{{month_start}}', '-26 months')
  AND month <= '{{month_start}}'
GROUP BY month, region, store, category
ORDER BY month, region, store, category

-- Each row is a whole month, so the data reaches the last day of the newest month (or today, while that month still runs).
-- Fictional company «Harbor Lane Market». Reads the table that «Load samples» creates in Dixi.
SELECT month, region, store, category,
       SUM(revenue)   AS revenue,
       SUM(orders)    AS orders,
       SUM(shrinkage) AS shrinkage,
       MIN(date(MAX(month), '+1 month', '-1 day'), date('now')) AS data_until
FROM "sample_sales"
WHERE "month" >= '{{from_date}}' AND "month" < '{{to_date}}'
GROUP BY month, region, store, category
ORDER BY month, region, store, category

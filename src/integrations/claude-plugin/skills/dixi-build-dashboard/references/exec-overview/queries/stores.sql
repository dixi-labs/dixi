-- «Top stores» and the «Stores» table: one row per store for the report month, with the same month a year earlier.
WITH m AS (SELECT MAX(month) AS cur FROM sample_sales WHERE month <= '{{month_start}}')
SELECT s.store, s.region,
       SUM(CASE WHEN s.month = m.cur THEN s.revenue END)                     AS revenue,
       SUM(CASE WHEN s.month = date(m.cur, '-12 months') THEN s.revenue END) AS revenue_ly,
       SUM(CASE WHEN s.month = m.cur THEN s.orders END)                      AS orders,
       SUM(CASE WHEN s.month = m.cur THEN s.shrinkage END)                   AS shrinkage
FROM sample_sales s, m
WHERE s.month IN (m.cur, date(m.cur, '-12 months'))
GROUP BY s.store, s.region
ORDER BY revenue DESC

-- «Revenue by category», «Revenue by region», «Region vs last year»: the report month and the same month a year
-- earlier, by region and category. At most 2 x 3 x 3 = 18 rows.
WITH m AS (SELECT MAX(month) AS cur FROM sample_sales WHERE month <= '{{month_start}}')
SELECT s.month, s.region, s.category,
       SUM(s.revenue) AS revenue
FROM sample_sales s, m
WHERE s.month IN (m.cur, date(m.cur, '-12 months'))
GROUP BY s.month, s.region, s.category
ORDER BY s.month, s.region, s.category

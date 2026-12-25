-- One row per month and store: every block of the page reads these rows.
-- Sales and refunds are added up separately, so that joining them cannot repeat an order.
WITH sold AS (
  SELECT DATE_TRUNC('month', order_date) AS month, store_id, SUM(amount) AS sales, COUNT(*) AS orders, MAX(order_date) AS data_until
  FROM orders
  WHERE status = 'completed' AND order_date >= '2025-11-01' AND order_date < '2026-12-01'
  GROUP BY 1, 2
), back AS (
  SELECT DATE_TRUNC('month', order_date) AS month, store_id, SUM(refund) AS refunds
  FROM refunds
  WHERE order_date >= '2025-11-01' AND order_date < '2026-12-01'
  GROUP BY 1, 2
)
SELECT sold.month, COALESCE(stores.region, 'Unknown') AS region, COALESCE(stores.name, 'Unknown') AS store,
       sold.sales, COALESCE(back.refunds, 0) AS refunds, sold.orders, sold.data_until
FROM sold
LEFT JOIN back ON back.month = sold.month AND back.store_id = sold.store_id
LEFT JOIN stores ON stores.id = sold.store_id
ORDER BY 1, 2, 3

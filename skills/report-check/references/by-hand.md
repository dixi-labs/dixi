# The same checks without Python

Work through the list with queries, and write down the result of each line.

1. **Duplicates.** `SELECT <grain>, COUNT(*) FROM (<query>) q GROUP BY <grain> HAVING COUNT(*) > 1` returns nothing.
2. **Total against the source.** `SUM` of the main amount in the query's result, and in the source table with the same conditions but without any join. Equal.
3. **Empty and text.** For each number column: how many rows are empty or did not convert? For each group column: how many are empty? Two spellings of one name?
4. **Dates.** First and last date of the result; missing periods between them; is the last one complete (`MAX(date)` in the source)?
5. **Each card.** Calculate it again with a query of its own, from the definition, without looking at the first query. Compare after rounding the way the page does.
6. **Each change.** Both numbers behind it: same length of period, same conditions. Percentages in points.
7. **Ratios.** Numerator and denominator added up first, then divided; both with the same conditions.
8. **Distinct counts.** Each total comes from its own query, not from adding up groups.
9. **Parts and total.** The table, the bars and the card give one total for the same period.
10. **Two queries, one number.** The same metric from both, for the same period.
11. **The last period against the ones before.** Under 60% or over 170% of the usual: find out why.

# Examples

All data is fictional.

| Example | What it shows | Needs |
|---|---|---|
| [`broken-report/`](broken-report) | A report that looks right and has three mistakes. One command finds them | Python |
| [`python/report-data-in-pandas.ipynb`](python/report-data-in-pandas.ipynb) | The data of a Dixi report in pandas, limited to the rows of the person who asks; a small backtest; the result sent back as a draft | Dixi with the samples, pandas, matplotlib |
| [`python/dixi.py`](python/dixi.py) | The client that the notebook uses: one file, standard library only | Python 3.9 or later |

## Find the mistakes

Open [`broken-report/report.html`](broken-report/report.html) in a browser first and look for them yourself. Then, from the root of the repository:

```bash
python skills/report-check/scripts/check_report.py examples/broken-report
```

The script recalculates every number on the page from the query results. The [report skills](../skills) make an AI run it before it hands a report over.

## Tests

CI runs both on every push: `examples/tests/` starts a real Dixi, loads the samples and runs every cell of the notebook.

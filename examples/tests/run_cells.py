"""Runs the code cells of the notebook, without Jupyter, and checks what matters in the result."""
import json
import sys
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
folder = Path(__file__).resolve().parent.parent / "python"
sys.dont_write_bytecode = True
sys.path.insert(0, str(folder))
notebook = json.loads((folder / "report-data-in-pandas.ipynb").read_text(encoding="utf-8"))
names = {}
for number, cell in enumerate(c for c in notebook["cells"] if c["cell_type"] == "code"):
    exec(compile("".join(cell["source"]), "cell %d" % (number + 1), "exec"), names)

sales, north = names["sales"], names["north"]
assert sales.region.nunique() == 3 and len(sales) > 500, "paging: every row is read"
assert set(north.region) == {"North"}, "the manager of North reads other regions"
assert len(north) == (sales.region == "North").sum()
assert "NOT published" in names["draft"]["status"]
roles = {r["report"]: r["your_role"] for r in names["Dixi"](names["url"], names["os"].environ["DIXI_TOKEN_NORTH"]).reports()}
assert roles == {"sample-sales": "viewer"}, roles
print("The notebook runs.")

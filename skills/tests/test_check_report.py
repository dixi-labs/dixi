"""python -m unittest discover -s skills/tests   (Python 3.8 or later, nothing to install)

Takes the example that passes, breaks one thing at a time, and expects the check to say so."""
import csv
import json
import re
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

SKILLS = Path(__file__).resolve().parent.parent
sys.dont_write_bytecode = True
sys.path.insert(0, str(SKILLS / "report-check" / "scripts"))
import check_report as cr  # noqa: E402

EXAMPLE = SKILLS / "report-check" / "assets" / "example"


class Broken(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.dir = Path(self.tmp) / "r"
        shutil.copytree(EXAMPLE, self.dir)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def json(self, name, change):
        p = self.dir / name
        j = json.loads(p.read_text(encoding="utf-8"))
        change(j)
        p.write_text(json.dumps(j), encoding="utf-8")

    def rows(self, change):
        p = self.dir / "results" / "sales.csv"
        with open(p, encoding="utf-8", newline="") as f:
            rows = list(csv.DictReader(f))
        rows = change(rows) or rows
        with open(p, "w", encoding="utf-8", newline="") as f:
            w = csv.DictWriter(f, rows[0])
            w.writeheader()
            w.writerows(rows)

    def found(self, level, text):
        lines = cr.Check(self.dir).run()
        hit = [x for x in lines if x["level"] == level and text in x["title"] + " " + x["detail"]]
        self.assertTrue(hit, "nothing about “%s” in %s" % (text, json.dumps(lines, indent=1, ensure_ascii=False)))

    def test_the_example_passes(self):
        lines = cr.Check(self.dir).run()
        self.assertEqual([x for x in lines if x["level"] != "ok"], [])
        self.assertEqual(len([x for x in lines if x["level"] == "ok"]), 2)

    def test_the_broken_report_of_the_examples(self):
        broken = SKILLS.parent / "examples" / "broken-report"
        if not broken.exists():
            self.skipTest("the skills were copied without the examples")
        found = [x["title"] for x in cr.Check(broken).run() if x["level"] != "ok"]
        self.assertEqual(len(found), 3, found)

    def test_a_wrong_number_on_the_page(self):
        self.json("figures.json", lambda j: j["figures"][1].update(shows="21,000"))
        self.found("problem", "Card: Orders shows 21,000")

    def test_a_wrong_change(self):
        self.json("figures.json", lambda j: j["figures"][0]["compare"].update(shows="+9.9%"))
        self.found("problem", "Net revenue, change shows +9.9%")

    def test_the_wrong_sign_of_a_change(self):
        def turn(j):
            c = j["figures"][0]["compare"]
            c["shows"] = ("−" if c["shows"][0] == "+" else "+") + c["shows"][1:]
        self.json("figures.json", turn)
        self.found("problem", "Net revenue, change shows")

    def test_a_join_that_repeats_rows(self):
        self.rows(lambda rows: rows + rows[-4:])
        self.found("problem", "returns 4 duplicate rows")

    def test_the_source_says_something_else(self):
        self.json("figures.json", lambda j: j["controls"][0].update(value=9999))
        self.found("problem", "does not match the source")

    def test_a_sum_of_decimals_equals_its_control(self):
        def exact(j):
            net = sum(round(float(r["sales"]) * 100) - round(float(r["refunds"]) * 100) for r in self.november()) / 100
            j["controls"] = [{"metric": "net_revenue", "query": "sales", "filter": {"month": "2026-11-01"}, "value": net, "tolerance": 0}]
        self.json("figures.json", exact)
        self.found("ok", "1 of 1 control totals match")
        self.json("figures.json", lambda j: j["controls"][0].update(value=round(j["controls"][0]["value"] + 0.01, 2)))
        self.found("problem", "does not match the source")

    def november(self):
        with open(self.dir / "results" / "sales.csv", encoding="utf-8", newline="") as f:
            return [r for r in csv.DictReader(f) if r["month"] == "2026-11-01"]

    def test_two_comparisons_on_one_card(self):
        def two(j):
            c = j["figures"][0]["compare"]
            j["figures"][0]["compare"] = [c, {"filter": {"month": "2026-10-01"}, "shows": "+77.7%"}]
        self.json("figures.json", two)
        self.found("problem", "Net revenue, change shows +77.7%")
        self.found("problem", "not on the page")

    def test_mistakes_in_figures_json_are_explained(self):
        def wrong(j):
            j["figures"][0]["shows"] = 483.7
            j["controls"][0]["metric"] = "sales"
        self.json("figures.json", wrong)
        self.found("problem", "must be the text on the page")
        self.found("problem", "is not the id of a metric in spec.json")

    def test_no_control_total(self):
        self.json("figures.json", lambda j: j.pop("controls"))
        self.found("look", "No total was compared with the source")

    def test_an_unfinished_month_against_a_whole_one(self):
        self.rows(lambda rows: [r.update(data_until="2026-11-18") for r in rows if r["month"] == "2026-11-01"] and None)
        self.found("problem", "compares an unfinished period with a whole one")

    def test_a_missing_month(self):
        self.rows(lambda rows: [r for r in rows if r["month"] != "2026-04-01"])
        self.found("look", "1 period is missing")

    def test_two_spellings(self):
        self.rows(lambda rows: rows[0].update(region="north "))
        self.found("problem", "one region is written in 2 ways")

    def test_text_in_a_number(self):
        self.rows(lambda rows: rows[0].update(sales="1,234.50"))
        self.found("problem", "sales holds text in 1 row")

    def test_a_partial_load(self):
        self.rows(lambda rows: [r.update(sales="10", refunds="0", orders="5") for r in rows if r["month"] == "2026-11-01"] and None)
        self.found("look", "in the last period is unusual")

    def test_distinct_counts_added_up(self):
        self.json("spec.json", lambda j: j["model"]["columns"]["orders"].update(notAcross=["store"]))
        self.found("problem", "counts things once and is added over several values of store")

    def test_risky_sql(self):
        (self.dir / "queries" / "sales.sql").write_text(
            "SELECT m, COUNT(DISTINCT id) AS orders, AVG(x) AS a FROM t WHERE d BETWEEN '2026-01-01' AND '2026-01-31'", encoding="utf-8")
        for text in ("COUNT DISTINCT", "uses AVG", "BETWEEN"):
            self.found("look", text)

    def test_two_queries_that_disagree(self):
        def second(j):
            j["queries"].append({"label": "total", "file": "queries/total.sql", "time": "month"})
            j["model"]["datasets"]["total"] = {"grain": ["month"]}
            j["model"]["reconcile"] = [{"metric": "orders", "datasets": ["sales", "total"], "where": {"month": "@latest"}}]
        self.json("spec.json", second)
        (self.dir / "results" / "total.csv").write_text("month,orders\n2026-11-01,5\n", encoding="utf-8")
        self.found("problem", "orders differs between two queries")

    def test_the_page_was_changed_afterwards(self):
        p = self.dir / "report.html"
        shows = json.loads((self.dir / "figures.json").read_text(encoding="utf-8"))["figures"][0]["shows"]
        p.write_text(p.read_text(encoding="utf-8").replace(shows, "$1"), encoding="utf-8")
        self.found("problem", "not on the page")

    def test_a_formula_it_cannot_read_is_not_called_right(self):
        self.json("spec.json", lambda j: j["model"]["metrics"][1].update(formula="MEDIAN([orders])"))
        self.found("look", "was not checked")
        self.found("problem", "could not be calculated")

    def test_nothing_to_check(self):
        shutil.rmtree(self.dir / "results")
        with self.assertRaises(cr.CannotRun):
            cr.Check(self.dir).run()


class Numbers(unittest.TestCase):
    def test_as_people_write_them(self):
        for text, want in (("$1.23M", 1.23e6), ("1,234", 1234), ("12.3%", 0.123), ("-0.4 pts", -0.004), ("−4.2%", -0.042), ("(1,234)", -1234),
                           ("▼ 3%", -0.03), ("+5", 5), ("€ 1.2bn", 1.2e9), ("1.5K", 1500), ("7 days", 7), ("3 months", 3), ("1,2 tỷ", None)):
            got = cr.read_shown(text, comma=want is None)
            self.assertAlmostEqual(got[0], want if want is not None else 1.2e9, msg=text)
        self.assertAlmostEqual(cr.read_shown("1.234,5", comma=True)[0], 1234.5)
        self.assertIsNone(cr.read_shown("n/a"))


class Files(unittest.TestCase):
    def test_every_skill_can_be_installed_alone(self):
        for f in sorted(SKILLS.glob("*/SKILL.md")):
            text = f.read_text(encoding="utf-8")
            head = re.match(r"---\n(.*?)\n---\n", text, re.S).group(1)
            meta = dict(line.split(": ", 1) for line in head.splitlines())
            self.assertEqual(meta["name"], f.parent.name)
            self.assertLessEqual(len(meta["description"]), 1024)
            self.assertEqual(meta["license"], "MIT")
            self.assertEqual((f.parent / "LICENSE.txt").read_bytes(), (SKILLS / "LICENSE").read_bytes())
            for path in re.findall(r"`((?:references|scripts|assets)/[^`\s]+)`", text):
                self.assertTrue((f.parent / path).exists(), "%s names %s" % (f, path))
        same = {(SKILLS / s / "references" / "files.md").read_bytes() for s in ("report-numbers", "report-page", "report-check")}
        self.assertEqual(len(same), 1, "references/files.md must be the same in the three skills")


if __name__ == "__main__":
    unittest.main()

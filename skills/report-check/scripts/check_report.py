#!/usr/bin/env python3
"""Recalculate every number a report shows from its own data, and look for the usual ways a report goes wrong.

    python check_report.py <report folder> [--json]

The folder holds (see references/files.md):
    spec.json              what each number means
    results/<label>.csv    what each query returned (.json works too)
    figures.json           what the page shows, and totals taken straight from the source
    queries/<label>.sql    optional, read for risky patterns
    report.html            optional, searched for the numbers in figures.json

Python 3.8 or later, nothing to install. It reads files and prints; it never changes anything and never goes online.
Exit code: 0 = no problems, 1 = problems found, 2 = the check could not run.
"""
import csv
import datetime as dt
import html
import json
import re
import sys
import unicodedata
from collections import OrderedDict
from pathlib import Path


class CannotRun(Exception):
    pass


class Unsupported(Exception):
    pass


# ── formulas: SUM([revenue]) / SUM([orders]) ─────────────────────────────────────────────────
TOKEN = re.compile(r"\s*(?:(\d+(?:\.\d+)?)|\[([^\]]+)\]|([A-Za-z]+)|([-+*/(),]))")
AGGS = ("SUM", "AVG", "MIN", "MAX", "COUNT", "COUNTD")


def tokens(src):
    out, pos, src = [], 0, src.strip()
    while pos < len(src):
        m = TOKEN.match(src, pos)
        if not m:
            raise Unsupported("cannot read “%s”" % src[pos:pos + 12])
        number, column, word, sign = m.groups()
        out.append(("num", float(number)) if number else ("col", column.strip()) if column
                   else ("word", word.upper()) if word else ("sign", sign))
        pos = m.end()
    return out


def parse(src):
    toks, at = tokens(src), [0]

    def peek():
        return toks[at[0]] if at[0] < len(toks) else (None, None)

    def take(kind=None, value=None):
        t = peek()
        if t[0] is None or (kind and t[0] != kind) or (value and t[1] != value):
            raise Unsupported("expected %s" % (value or kind or "more"))
        at[0] += 1
        return t

    def sum_():
        a = product()
        while peek() in (("sign", "+"), ("sign", "-")):
            a = ("op", take()[1], a, product())
        return a

    def product():
        a = unary()
        while peek() in (("sign", "*"), ("sign", "/")):
            a = ("op", take()[1], a, unary())
        return a

    def unary():
        if peek() == ("sign", "-"):
            take()
            return ("op", "-", ("num", 0.0), unary())
        return atom()

    def atom():
        kind, value = peek()
        if kind == "num":
            take()
            return ("num", value)
        if kind == "col":
            take()
            return ("metric", value)
        if (kind, value) == ("sign", "("):
            take()
            inner = sum_()
            take("sign", ")")
            return inner
        if kind == "word":
            take()
            take("sign", "(")
            if value in AGGS:
                column = take("col")[1]
                take("sign", ")")
                return ("agg", value, column)
            if value == "ABS":
                inner = sum_()
                take("sign", ")")
                return ("abs", inner)
            if value == "ROUND":
                inner, digits = sum_(), 0
                if peek() == ("sign", ","):
                    take()
                    digits = int(take("num")[1])
                take("sign", ")")
                return ("round", inner, digits)
            raise Unsupported("the function %s is not supported" % value)
        raise Unsupported("the formula ends too early" if kind is None else "unexpected “%s”" % value)

    tree = sum_()
    if peek()[0] is not None:
        raise Unsupported("unexpected “%s”" % peek()[1])
    return tree


def number(v):
    """The number in a cell, or None. Text such as «1,234» is not a number: see text_in_number."""
    if v is None or isinstance(v, bool) or v == "":
        return None
    try:
        n = float(v)
    except (TypeError, ValueError):
        return None
    return n if n == n and abs(n) != float("inf") else None


class Model:
    def __init__(self, spec):
        m = spec.get("model") or {}
        self.columns = m.get("columns") or {}
        self.metrics = OrderedDict((x.get("id"), x) for x in m.get("metrics") or [])
        self.by_label = {str(c.get("label", "")).strip().lower(): n for n, c in self.columns.items() if c.get("label")}
        self.names = {str(x.get("name", "")).strip().lower(): i for i, x in self.metrics.items()}
        self.trees = {}

    def column(self, name, row):
        low = name.strip().lower()
        real = {k.lower(): k for k in row}
        return real.get(low) or real.get(str(self.by_label.get(low, "")).lower())

    def tree(self, metric, path=()):
        key = metric.strip().lower()
        ident = next((i for i in self.metrics if str(i).lower() == key), None) or self.names.get(key)
        if ident is None:
            raise Unsupported("[%s] is not a metric of this report; a column belongs inside SUM( ) or another function" % metric)
        if ident in path:
            raise Unsupported("“%s” refers to itself" % ident)
        if ident not in self.trees:
            self.trees[ident] = self._resolve(parse(str(self.metrics[ident].get("formula") or "")), path + (ident,))
        return self.trees[ident]

    def _resolve(self, t, path):
        if t[0] == "metric":
            return self.tree(t[1], path)
        return tuple(self._resolve(x, path) if isinstance(x, tuple) else x for x in t)

    def aggs(self, t):
        if t[0] == "agg":
            return [(t[1], t[2])]
        return [a for x in t if isinstance(x, tuple) for a in self.aggs(x)]

    def value(self, t, rows):
        kind = t[0]
        if kind == "num":
            return t[1]
        if kind == "agg":
            column = self.column(t[2], rows[0]) if rows else None
            if rows and column is None:
                raise Unsupported("there is no column “%s” in the data" % t[2])
            cells = [r[column] for r in rows if r[column] not in (None, "")] if rows else []
            if t[1] == "COUNT":
                return float(len(cells))
            if t[1] == "COUNTD":
                return float(len(set(map(str, cells))))
            ns = [n for n in map(number, cells) if n is not None]
            if not ns:
                return None
            return {"SUM": sum, "MIN": min, "MAX": max, "AVG": lambda x: sum(x) / len(x)}[t[1]](ns)
        if kind in ("abs", "round"):
            v = self.value(t[1], rows)
            return None if v is None else abs(v) if kind == "abs" else round(v, t[2])
        a, b = self.value(t[2], rows), self.value(t[3], rows)
        if a is None or b is None or (t[1] == "/" and b == 0):
            return None
        return {"+": a + b, "-": a - b, "*": a * b}[t[1]] if t[1] != "/" else a / b


# ── numbers as people write them: $1.23M · 12.3% · +0.4 pts · (1,234) ─────────────────────────
UNITS = {"k": 1e3, "thousand": 1e3, "m": 1e6, "mn": 1e6, "mm": 1e6, "million": 1e6, "b": 1e9, "bn": 1e9, "billion": 1e9,
         "tn": 1e12, "trillion": 1e12, "tr": 1e6, "triệu": 1e6, "tỷ": 1e9, "tỉ": 1e9}


def read_shown(text, comma=False):
    """→ (value, how far a correctly rounded number may be away). comma=True: 1.234,5 is 1234.5"""
    s = unicodedata.normalize("NFC", str(text)).replace("\u2212", "-").replace("\u00a0", " ").replace("\u202f", " ")
    m = re.search(r"\d[\d.,' ]*", s)
    if not m:
        return None
    digits = m.group(0).strip(" .,'")
    before, after = s[:m.start()], s[m.start() + len(digits):].strip().lower()
    digits = digits.replace(" ", "").replace("'", "")
    digits = digits.replace(".", "").replace(",", ".") if comma else digits.replace(",", "")
    try:
        value = float(digits)
    except ValueError:
        return None
    step = 10.0 ** -(len(digits.split(".")[1]) if "." in digits else 0)
    word = re.match(r"[^\W\d_]+", after)
    scale = UNITS.get(word.group(0), 1.0) if word else 1.0
    if re.match(r"(%|pts?\b|pp\b|points?\b|percent)", after):
        scale = 0.01
    if re.search(r"-|▼|↓|\($", before.strip()):
        value = -value
    return value * scale, step * scale * 0.5


# ── dates ────────────────────────────────────────────────────────────────────────────────────
def day(v):
    m = re.match(r"(\d{4})-(\d{2})(?:-(\d{2}))?", str(v or ""))
    try:
        return dt.date(int(m.group(1)), int(m.group(2)), int(m.group(3) or 1)) if m else None
    except ValueError:
        return None


def add_months(d, n):
    y, m = divmod(d.year * 12 + d.month - 1 + n, 12)
    return dt.date(y, m + 1, 1)


def step_of(days):
    """How far apart the periods are: ("month", 1), ("day", 7) …"""
    if all(d.day == 1 for d in days) and (len(days) > 1 or days):
        gaps = [(b.year - a.year) * 12 + b.month - a.month for a, b in zip(days, days[1:])]
        return "month", min(gaps) if gaps else 1
    gaps = [(b - a).days for a, b in zip(days, days[1:])]
    return "day", min(gaps) if gaps else 1


def after(d, step):
    return add_months(d, step[1]) if step[0] == "month" else d + dt.timedelta(days=step[1])


# ── the check ────────────────────────────────────────────────────────────────────────────────
class Check:
    def __init__(self, folder):
        self.dir, self.lines = Path(folder), []
        self.spec = self._json("spec.json", True)
        self.fig = self._json("figures.json", False) or {}
        if isinstance(self.fig, list):
            self.fig = {"figures": self.fig}
        self.model, self.data, self.unfinished = Model(self.spec), OrderedDict(), {}
        self.comma = self.fig.get("decimal") == ","

    def say(self, level, title, detail=""):
        self.lines.append({"level": level, "title": title, "detail": detail})

    def _json(self, name, needed):
        p = self.dir / name
        if not p.exists():
            if needed:
                raise CannotRun("There is no %s in %s." % (name, self.dir))
            return None
        try:
            return json.loads(p.read_text(encoding="utf-8-sig"))
        except ValueError as e:
            raise CannotRun("%s is not valid JSON: %s" % (name, e))

    def load(self):
        for q in self.spec.get("queries") or []:
            label = q.get("label")
            as_csv, as_json = self.dir / "results" / ("%s.csv" % label), self.dir / "results" / ("%s.json" % label)
            if as_csv.exists():
                with open(as_csv, encoding="utf-8-sig", newline="") as f:
                    self.data[label] = list(csv.DictReader(f))
            elif as_json.exists():
                j = json.loads(as_json.read_text(encoding="utf-8-sig"))
                self.data[label] = j.get("rows", []) if isinstance(j, dict) else j
            else:
                self.say("problem", "The result of query “%s” is missing" % label, "Save what it returned as results/%s.csv." % label)
        if not self.data:
            raise CannotRun("No query results: nothing to calculate with.")

    # definitions
    def definitions(self):
        if not self.model.metrics:
            self.say("problem", "No number is defined", "spec.json → model.metrics is empty.")
        for i, m in self.model.metrics.items():
            missing = [k for k in ("name", "formula", "desc") if not m.get(k)]
            if missing:
                self.say("look", "“%s” has no %s" % (i, " and no ".join(missing)), "A reader cannot tell what it counts.")
            try:
                aggs = self.model.aggs(self.model.tree(i))
            except Unsupported as e:
                self.say("look", "The formula of “%s” was not checked" % i, "%s. Check this number by hand." % e)
                continue
            for fn, c in aggs:
                homes = [l for l, rows in self.data.items() if rows and self.model.column(c, rows[0])]
                if not homes and any(self.data.values()):
                    self.say("problem", "“%s” uses a column that no query returns: %s" % (i, c))
                if fn == "AVG":
                    self.say("look", "“%s” averages rows that may already be totals" % i,
                             "AVG([%s]) gives every row the same weight. Return the sum and the count, and divide them." % c)

    # rows
    def rows(self):
        sets = (self.spec.get("model") or {}).get("datasets") or {}
        used = set()
        for i in self.model.metrics:
            try:
                used |= {c for fn, c in self.model.aggs(self.model.tree(i)) if fn in ("SUM", "AVG", "MIN", "MAX")}
            except Unsupported:
                pass
        for q in self.spec.get("queries") or []:
            label = q.get("label")
            rows = self.data.get(label)
            if rows is None:
                continue
            if not rows:
                self.say("problem", "Query “%s” returned no rows" % label)
                continue
            real = lambda c: self.model.column(c, rows[0])
            grain = (sets.get(label) or {}).get("grain")
            if not grain:
                self.say("look", "Query “%s”: what one row stands for is not written down" % label,
                         "Add model.datasets.%s.grain, so that duplicates can be found." % label)
            elif any(real(c) is None for c in grain):
                self.say("problem", "Query “%s” does not return %s" % (label, ", ".join(c for c in grain if real(c) is None)))
            else:
                seen, twice = set(), []
                for r in rows:
                    k = tuple(str(r[real(c)]) for c in grain)
                    if k in seen:
                        twice.append(k)
                    seen.add(k)
                if twice:
                    self.say("problem", "Query “%s” returns %s" % (label, count(len(twice), "duplicate row", "duplicate rows")),
                             "Expected one row per %s. Twice: %s. A join probably repeats rows, and every total is too high."
                             % (", ".join(grain), "; ".join(" · ".join(k) for k in twice[:3])))
            for c in sorted(used):
                col = real(c)
                if col is None:
                    continue
                cells = [r[col] for r in rows if r[col] not in (None, "")]
                bad = [v for v in cells if number(v) is None]
                if not cells:
                    self.say("problem", "Query “%s”: %s has no values" % (label, c), "Renamed or removed in the source?")
                elif bad:
                    self.say("problem", "Query “%s”: %s holds text in %s" % (label, c, count(len(bad), "row", "rows")),
                             "For example “%s”. These rows are left out of every total." % bad[0])
                elif len(cells) < len(rows):
                    self.say("look", "Query “%s”: %s is empty in %d of %d rows" % (label, c, len(rows) - len(cells), len(rows)))
            time = real(q["time"]) if q.get("time") else None
            groups = [c for c in rows[0] if c != time and c.lower() != "data_until"
                      and (c in (grain or []) or (self.model.columns.get(c) or {}).get("use"))]
            for c in groups:
                empty = sum(1 for r in rows if r[c] in (None, ""))
                if empty:
                    self.say("look", "Query “%s”: %s no %s" % (label, count(empty, "row has", "rows have"), c), "They are in the total but in no group.")
                same = {}
                for v in {str(r[c]) for r in rows if r[c] not in (None, "")}:
                    same.setdefault(re.sub(r"\s+", " ", unicodedata.normalize("NFC", v)).strip().casefold(), []).append(v)
                for vs in same.values():
                    if len(vs) > 1:
                        self.say("problem", "Query “%s”: one %s is written in %d ways" % (label, c, len(vs)),
                                 " / ".join("“%s”" % v for v in sorted(vs)) + ". It is split into separate groups.")
            if time:
                self.periods(label, rows, time)
            elif q.get("time"):
                self.say("problem", "Query “%s” does not return its date column %s" % (label, q["time"]))

    def periods(self, label, rows, time):
        dates = {str(r[time]): day(r[time]) for r in rows}
        wrong = [k for k, v in dates.items() if v is None]
        if wrong:
            self.say("problem", "Query “%s”: %s is not always a date" % (label, time), "For example “%s”. Write dates as YYYY-MM-DD." % wrong[0])
        days = sorted({d for d in dates.values() if d})
        if not days:
            return
        step = step_of(days)
        have, missing, d = set(days), [], days[0]
        while d < days[-1] and len(missing) < 400:
            if d not in have:
                missing.append(d)
            d = after(d, step)
        if missing:
            self.say("look", "Query “%s”: %s missing between %s and %s" % (label, count(len(missing), "period is", "periods are"), days[0], days[-1]),
                     "First: %s. No business, or not loaded? A line drawn across them hides it." % ", ".join(map(str, missing[:3])))
        until = self.model.column("data_until", rows[0])
        if until:
            for d in days[-2:]:
                last = max((x for x in (day(r[until]) for r in rows if day(r[time]) == d) if x), default=None)
                end = after(d, step) - dt.timedelta(days=1)
                if last and last < end:
                    self.unfinished[(label, d)] = last
                    self.say("look", "Query “%s”: the period %s is not complete" % (label, d),
                             "Data until %s, the period ends %s. Say so on the page, and do not compare it with a whole one." % (last, end))
        elif step != ("day", 1):
            self.say("look", "Query “%s”: cannot tell whether the last period (%s) is complete" % (label, days[-1]),
                     "Also return MAX(<date>) AS data_until.")
        for i in self.model.metrics:
            try:
                tree = self.model.tree(i)
                if {fn for fn, _ in self.model.aggs(tree)} != {"SUM"} or tree[0] != "agg":
                    continue
                per = [(d, self.model.value(tree, [r for r in rows if day(r[time]) == d])) for d in days[-7:]]
            except Unsupported:
                continue
            per = [(d, v) for d, v in per if v is not None and (label, d) not in self.unfinished]
            if len(per) < 4:
                continue
            usual = sorted(v for _, v in per[:-1])[(len(per) - 1) // 2]
            if usual > 0 and not 0.6 <= per[-1][1] / usual <= 1.7:
                self.say("look", "%s in the last period is unusual" % (self.model.metrics[i].get("name") or i),
                         "%s: %s; usually about %s. True, or a partial load?" % (per[-1][0], plain(per[-1][1]), plain(usual)))

    def sql(self):
        for q in self.spec.get("queries") or []:
            p = self.dir / str(q.get("file") or "queries/%s.sql" % q.get("label"))
            if not p.is_file():
                continue
            s = re.sub(r"--[^\n]*|/\*.*?\*/", " ", p.read_text(encoding="utf-8-sig"), flags=re.S)
            for m in re.finditer(r"COUNT\s*\(\s*DISTINCT\b[^)]*\)+\s+(?:AS\s+)?[\"`\[]?(\w+)", s, re.I):
                c = self.model.columns.get(m.group(1)) or {}
                if "notAcross" not in c:
                    self.say("look", "%s counts things once (COUNT DISTINCT)" % m.group(1),
                             "Adding it over groups counts some twice. Write in model.columns.%s.notAcross which columns it must not be added over, or [] when none." % m.group(1))
            if re.search(r"\bAVG\s*\(", s, re.I):
                self.say("look", "%s uses AVG" % p.name, "An average cannot be added up or averaged again. Return the sum and the count.")
            if re.search(r"\bBETWEEN\s+(?:DATE\s*|TIMESTAMP\s*)?'\d{4}-\d{2}-\d{2}'", s, re.I):
                self.say("look", "%s filters dates with BETWEEN" % p.name,
                         "On a column with a time, the last day is cut at midnight. Use >= the first day AND < the day after the last.")

    # what the page shows
    def pick(self, label, flt):
        rows = self.data.get(label)
        if rows is None:
            raise Unsupported("there is no query “%s”" % label)
        for c, want in (flt or {}).items():
            col = self.model.column(c, rows[0]) if rows else None
            if rows and col is None:
                raise Unsupported("query “%s” has no column “%s”" % (label, c))
            if want == "@latest":
                want = max((str(r[col]) for r in rows if r[col] not in (None, "")), default="")
            if isinstance(want, dict):
                lo, hi = day(want.get("from")), day(want.get("to"))
                rows = [r for r in rows if day(r[col]) and (not lo or day(r[col]) >= lo) and (not hi or day(r[col]) < hi)]
            else:
                ok = {str(x) for x in (want if isinstance(want, list) else [want])}
                rows = [r for r in rows if str(r[col]) in ok]
        return rows

    def calc(self, x, flt):
        name = str(x.get("metric"))
        if name.lower() not in [str(k).lower() for k in list(self.model.metrics) + list(self.model.names)]:
            raise Unsupported("“%s” is not the id of a metric in spec.json. It has: %s" % (name, ", ".join(map(str, self.model.metrics)) or "none"))
        tree, rows = self.model.tree(name), self.pick(x.get("query") or next(iter(self.data)), flt)
        for _, c in self.model.aggs(tree):
            col = self.model.column(c, rows[0]) if rows else None
            for other in (self.model.columns.get(col) or {}).get("notAcross") or []:
                if len({str(r.get(other)) for r in rows}) > 1:
                    raise ValueError("%s counts things once and is added over several values of %s, so some are counted twice" % (col, other))
        return self.model.value(tree, rows), rows

    def open_periods(self, label, rows):
        q = next((x for x in self.spec.get("queries") or [] if x.get("label") == label), {})
        t = self.model.column(q["time"], rows[0]) if rows and q.get("time") else None
        return bool(t) and any((label, day(r[t])) in self.unfinished for r in rows)

    def figures(self):
        figs = self.fig.get("figures") or []
        if not figs:
            self.say("look", "No number of the page was checked", "List the numbers it shows in figures.json.")
        good = 0
        for f in figs:
            where = f.get("where") or f.get("metric")
            label = f.get("query") or next(iter(self.data))
            try:
                now, rows = self.calc(f, f.get("filter"))
                before = len(self.lines)
                self.compare(where, f.get("shows"), now)
                for c in changes(f):
                    then, old = self.calc(f, dict(f.get("filter") or {}, **(c.get("filter") or {})))
                    if then is None or (c.get("as", "pct") == "pct" and then == 0):
                        self.say("problem", "%s: there is nothing to compare with" % where, "No value for %s." % json.dumps(c.get("filter"), ensure_ascii=False))
                    elif now is not None:
                        change = (now - then) / abs(then) if c.get("as", "pct") == "pct" else now - then
                        self.compare(where + ", change", c.get("shows"), change)
                    if self.open_periods(label, rows) != self.open_periods(label, old):
                        self.say("problem", "%s compares an unfinished period with a whole one" % where,
                                 "Compare the same number of days, or the last complete period.")
                good += len(self.lines) == before
            except Unsupported as e:
                self.say("problem", "%s could not be calculated" % where, str(e) + ".")
            except ValueError as e:
                self.say("problem", "%s is wrong" % where, str(e) + ".")
        if good:
            self.say("ok", "%d of %d numbers on the page match the data" % (good, len(figs)))

    def compare(self, where, shows, true):
        if true is None:
            if str(shows).strip().lower() not in ("", "none", "–", "—", "-", "n/a", "no data"):
                self.say("problem", "%s shows %s, but the data has no value" % (where, shows))
            return
        if not isinstance(shows, str):
            self.say("problem", "%s: “shows” must be the text on the page, in quotes" % where, "Found %s." % json.dumps(shows, ensure_ascii=False))
            return
        got = read_shown(shows, self.comma)
        if got is None:
            self.say("problem", "%s: “%s” is not a number" % (where, shows))
        elif abs(got[0] - true) > got[1] * (1 + 1e-6) + abs(true) * 1e-9:
            self.say("problem", "%s shows %s" % (where, shows), "The data gives %s." % plain(true))

    def controls(self):
        cs = self.fig.get("controls") or []
        if not cs:
            self.say("look", "No total was compared with the source itself",
                     "Everything above only shows that the page agrees with the query. Take one or two totals from the source another way and add them to “controls”.")
        good = 0
        for c in cs:
            name = "%s (%s)" % (c.get("metric"), c.get("from") or "control total")
            try:
                v, _ = self.calc(c, c.get("filter"))
                want, tol = float(c["value"]), float(c.get("tolerance", 0.1))
            except (Unsupported, ValueError, KeyError, TypeError) as e:
                self.say("problem", "The control total of %s could not be used" % name, str(e))
                continue
            off = None if v is None else abs(v - want) / abs(want) * 100 if want else (0 if v == 0 else 100)
            if off is None or off > tol + 1e-7:   # 1e-7: sums of decimals are never exact to the last digit
                self.say("problem", "%s does not match the source" % name,
                         "The query gives %s, the source %s%s." % (plain(v), plain(want), "" if off is None else " (%.2f%% apart)" % off))
            else:
                good += 1
        if good:
            self.say("ok", "%d of %d control totals match the source" % (good, len(cs)))

    def reconcile(self):
        for r in (self.spec.get("model") or {}).get("reconcile") or []:
            got = []
            for label in r.get("datasets") or []:
                rows = self.data.get(label) or []
                flt = {k: v for k, v in (r.get("where") or {}).items() if rows and self.model.column(k, rows[0])}
                try:
                    got.append((label, self.calc({"metric": r.get("metric"), "query": label}, flt)[0]))
                except (Unsupported, ValueError) as e:
                    self.say("problem", "%s could not be compared between queries" % r.get("metric"), str(e))
            got = [(l, v) for l, v in got if v is not None]
            for label, v in got[1:]:
                base = got[0][1]
                off = abs(v - base) / abs(base) * 100 if base else (0 if v == 0 else 100)
                if off > float(r.get("tolerance", 0.5)) + 1e-7:
                    self.say("problem", "%s differs between two queries" % r.get("metric"),
                             "“%s” gives %s, “%s” gives %s." % (got[0][0], plain(base), label, plain(v)))

    def page(self):
        p = self.dir / "report.html"
        figs = [x["shows"] for f in self.fig.get("figures") or [] for x in [f] + changes(f) if x.get("shows") and isinstance(x["shows"], str)]
        if not p.exists() or not figs:
            return
        raw = p.read_text(encoding="utf-8-sig", errors="replace")
        text = re.sub(r"(?is)<(script|style)\b.*?</\1>", " ", raw)
        squash = lambda s: re.sub(r"\s+", "", html.unescape(s))
        text = squash(re.sub(r"<[^>]+>", " ", text))
        gone = [s for s in figs if squash(str(s)) not in text]
        if len(gone) == len(figs) and "<script" in raw.lower():
            self.say("look", "The page writes its numbers with JavaScript", "Open it and compare each number with figures.json by eye.")
        elif gone:
            self.say("problem", "%s of figures.json not on the page" % count(len(gone), "number", "numbers"), "For example “%s”. Was the page changed afterwards?" % gone[0])

    def run(self):
        self.load()
        self.definitions()
        self.rows()
        self.sql()
        self.reconcile()
        self.figures()
        self.controls()
        self.page()
        return self.lines


def changes(f):
    """The comparisons of one figure: none, one, or a list (last month and last year)."""
    c = f.get("compare") or []
    return c if isinstance(c, list) else [c]


def count(n, one, many):
    return "%d %s" % (n, one if n == 1 else many)


def plain(v):
    if v is None:
        return "nothing"
    return ("%.4f" % v).rstrip("0").rstrip(".") if abs(v) < 1 else "{:,.2f}".format(v).rstrip("0").rstrip(".")


NOT_CHECKED = ("Not checked: whether the definitions are the right ones for this company, whether the source itself is right, "
               "and how the page looks. A person confirms the first; you open the page for the last.")


def main(argv):
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")
    args = [a for a in argv if not a.startswith("--")]
    if len(args) != 1 or "--help" in argv:
        print(__doc__.strip())
        return 2
    try:
        lines = Check(args[0]).run()
    except CannotRun as e:
        print("The check could not run. %s" % e, file=sys.stderr)
        return 2
    problems, look = [x for x in lines if x["level"] == "problem"], [x for x in lines if x["level"] == "look"]
    if "--json" in argv:
        print(json.dumps({"problems": problems, "look": look, "ok": [x for x in lines if x["level"] == "ok"], "not_checked": NOT_CHECKED},
                         ensure_ascii=False, indent=1))
        return 1 if problems else 0
    for title, group in (("PROBLEMS: fix these", problems), ("LOOK AT THESE: right, or explain them on the page", look),
                         ("GOOD", [x for x in lines if x["level"] == "ok"])):
        if group:
            print("\n" + title)
            for x in group:
                print("  - %s%s" % (x["title"], "\n      " + x["detail"] if x["detail"] else ""))
    print("\n%s, %d to look at.\n%s" % (count(len(problems), "problem", "problems"), len(look), NOT_CHECKED))
    return 1 if problems else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))

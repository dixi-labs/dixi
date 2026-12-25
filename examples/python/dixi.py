"""A small Dixi client for scripts and notebooks. One file, Python 3.9 or later, nothing to install.

    from dixi import Dixi
    d = Dixi("https://localhost:8443", token="dixi_...", verify=False)     # verify=False: self-signed certificate of a local trial
    d.reports()                                   # the reports this person may open
    d.rows("sample-sales", "main.json")           # the data behind one, without the rows this person may not see
    d.call("query_metrics", metrics=["revenue"])  # any tool of the MCP server, see docs/mcp.md

Create the token in Dixi: Account -> AI access. Read it from an environment variable; do not save it in a notebook.
"""
import json
import ssl
import urllib.error
import urllib.request

PAGE = 500  # the most rows Dixi returns in one answer


class DixiError(Exception):
    pass


class Dixi:
    def __init__(self, url, token, verify=True):
        self.url, self.token = url.rstrip("/") + "/mcp", token
        self.tls = None if verify else ssl._create_unverified_context()

    def call(self, tool, **arguments):
        """Runs one tool of the MCP server and returns its answer as a dict."""
        body = {"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool, "arguments": arguments}}
        request = urllib.request.Request(self.url, json.dumps(body).encode(), {
            "Content-Type": "application/json", "Accept": "application/json, text/event-stream",
            "Authorization": "Bearer " + self.token, "User-Agent": "dixi-python-example"})
        try:
            with urllib.request.urlopen(request, timeout=120, context=self.tls) as answer:
                reply = json.load(answer)
        except urllib.error.HTTPError as e:
            raise DixiError("HTTP %s: %s" % (e.code, e.read().decode(errors="replace")[:300])) from None
        if "error" in reply:
            raise DixiError(reply["error"]["message"])
        result = reply["result"]
        if result.get("isError"):
            raise DixiError(result["content"][0]["text"])
        return result["structuredContent"]

    def reports(self):
        return self.call("list_reports")["reports"]

    def rows(self, report, file, **query):
        """All rows of one data file of a report, as a list of dicts: pandas.DataFrame(d.rows(...))."""
        out = []
        while True:
            page = self.call("query_report_data", report=report, file=file, limit=PAGE, offset=len(out), **query)
            out += page["rows"]
            if not page["rows"] or len(out) >= page["total_rows"]:
                return out

    def send_draft(self, code, title, note, files):
        """Sends a new report, {path: text}. It waits as a draft: a person looks at it and publishes it."""
        return self.call("create_report", code=code, title=title, note=note,
                         files=[{"path": p, "content": text} for p, text in files.items()])

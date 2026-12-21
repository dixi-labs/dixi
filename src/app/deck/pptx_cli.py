"""Assemble a PPTX deck — command-line version for Dixi (called from Node).

The FastAPI app in `4-app/server` calls `pptx_builder.assemble()` directly. This app is
Node, so server.js receives the multipart, writes a job folder, then calls:

    python3 deck/pptx_cli.py <job-folder>
        <job-folder>/manifest.json      manifest sent by the builder
        <job-folder>/img/<name>         one file per image, NAME = key in the manifest
    → writes <job-folder>/out.pptx, prints a summary (JSON) to stdout

    python3 deck/pptx_cli.py --selftest
    → prints JSON: Python version, python-pptx, template slide count, tag count

The assembly code (pptx_builder.py, slidemap.py) is a VERBATIM copy from 4-app/server —
fix it there and copy it back, do not edit only one side.
"""

from __future__ import annotations

import base64
import json
import os
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

WORK = Path(os.environ.get("DECK_WORK_DIR") or "/tmp/dixi/_deck")


def prepare() -> Path:
    """Unpack the template + slide map into a writable folder. Runs once."""
    WORK.mkdir(parents=True, exist_ok=True)
    tpl = WORK / "deck-template.pptx"
    if not tpl.is_file():
        raw = (HERE / "deck-template.pptx.b64").read_text(encoding="ascii")
        tpl.write_bytes(base64.b64decode("".join(raw.split())))
    for name in ("slide-map.json", "slide-map.default.json"):
        src, dst = HERE / name, WORK / name
        if src.is_file() and not dst.is_file():
            shutil.copyfile(src, dst)
    return tpl


def selftest() -> dict:
    out: dict = {"python": sys.version.split()[0], "work_dir": str(WORK)}
    try:
        import pptx  # noqa: F401
    except Exception as e:  # noqa: BLE001
        out["ok"] = False
        out["error"] = f"python-pptx is not installed: {type(e).__name__}: {e}"
        return out
    out["python_pptx"] = getattr(pptx, "__version__", "?")
    try:
        tpl = prepare()
        from pptx import Presentation

        prs = Presentation(str(tpl))
        out["template"] = {"path": str(tpl), "bytes": tpl.stat().st_size, "slides": len(prs.slides)}
        import pptx_builder

        smap = pptx_builder.slide_map()
        out["slide_map"] = {"tags": len(smap.get("tags") or {}), "blocks": len(smap.get("order") or [])}
        out["ok"] = True
    except Exception as e:  # noqa: BLE001
        out["ok"] = False
        out["error"] = f"{type(e).__name__}: {e}"
    return out


def run(job_dir: str) -> dict:
    prepare()
    import pptx_builder

    job = Path(job_dir)
    manifest = json.loads((job / "manifest.json").read_text(encoding="utf-8"))
    images: dict[str, bytes] = {}
    img_dir = job / "img"
    if img_dir.is_dir():
        for f in sorted(img_dir.iterdir()):
            if f.is_file():
                images[f.name] = f.read_bytes()
    if not images:
        raise SystemExit("no images in the job folder")
    data, report = pptx_builder.assemble(manifest, images)
    (job / "out.pptx").write_bytes(data)
    return report


def main(argv: list[str]) -> int:
    if len(argv) >= 2 and argv[1] == "--selftest":
        res = selftest()
        print(json.dumps(res, ensure_ascii=True))
        return 0 if res.get("ok") else 3
    if len(argv) < 2:
        print(json.dumps({"error": "missing job folder path"}, ensure_ascii=True))
        return 2
    try:
        report = run(argv[1])
    except Exception as e:  # noqa: BLE001
        print(json.dumps({"error": f"{type(e).__name__}: {e}"}, ensure_ascii=True))
        return 1
    print(json.dumps(report, ensure_ascii=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))

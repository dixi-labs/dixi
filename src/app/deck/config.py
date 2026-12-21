"""Config snippet for pptx_builder.py / slidemap.py when running inside Dixi.

Those two modules take the template path and the slide map from `config`. The FastAPI app in
`4-app/server` has a full config.py (Databricks, datastore, periods…); here only
two paths are needed, so this minimal version is kept instead of pulling over the whole original config.

The template and slide map live in the app source as text files (the template is
base64 because the source package only accepts UTF-8); pptx_cli.py unpacks them into DECK_WORK_DIR before
calling. That folder must be WRITABLE: slidemap.py saves its own .default.json copy.
"""

from __future__ import annotations

import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
WORK = Path(os.environ.get("DECK_WORK_DIR") or "/tmp/dixi/_deck")

TEMPLATE_PPTX = Path(os.environ.get("DIXI_TEMPLATE_PPTX") or (WORK / "deck-template.pptx"))
SLIDE_MAP_FILE = Path(os.environ.get("DIXI_SLIDE_MAP") or (WORK / "slide-map.json"))

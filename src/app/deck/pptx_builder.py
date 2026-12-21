"""Assemble a PPTX deck from images rendered by the browser.

Principle (decision Q3): the browser renders images, the server ONLY assembles. No
headless browser on the VPS — that is the most RAM-hungry component (~1 GB).

The common format comes from the published deck: the client's deck template (`deck-template.pptx`)
keeps the client's slide master, 3 layouts, logo and header bar, and each slide's
title; all data images of the old period have been removed.

How assembly works:
  · each tag has N ready places (slots), which are slides in the template
  · the tag's i-th image goes into the i-th slot, placed in the image frame measured from the original deck
  · more images than slots  → clone the group's last slide
  · fewer images            → delete the extra slots (empty slots, no authored content)
  · cover, agenda, section and Promotion/Landing slides → NOT touched
"""

from __future__ import annotations

import copy
import io
from datetime import datetime
from typing import Any

import slidemap
from config import TEMPLATE_PPTX
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.text import MSO_ANCHOR
from pptx.oxml.ns import qn
from pptx.util import Pt

# Text on slides: the deck theme font (Aptos), navy from the deck palette.
BODY_FONT = "Aptos"
BODY_COLOR = RGBColor(0x0E, 0x28, 0x41)
BODY_MARGIN = 400000        # left/right margin of the text box ≈ 0.44 inch
BODY_GAP = 120000           # gap between image and text

def slide_map(reload: bool = False) -> dict[str, Any]:
    """Tag → slide map. Reading/writing lives in `slidemap.py`."""
    return slidemap.load(reload=reload)


# ── Slide operations python-pptx has no API for ──────────────────────────────
def _snapshot(slide) -> list:
    """Snapshot the slot's shape tree while it is still CLEAN (no image placed).

    Must be taken first: cloning from a slot that already has an image carries
    the previous slide's image along — the deck ends up with two stacked images on one slide.
    """
    return [copy.deepcopy(shp._element) for shp in slide.shapes]


def _clone_slide(prs, layout, snapshot: list):
    """Clone a slot (used when there are more images than template slots).

    Template slots only hold a title — no image, no media relationships —
    so copying the shape tree is enough, the rels need not be cloned.
    """
    dest = prs.slides.add_slide(layout)
    for shp in list(dest.shapes):                    # remove placeholders the layout adds automatically
        shp._element.getparent().remove(shp._element)
    for el in snapshot:
        dest.shapes._spTree.append(copy.deepcopy(el))
    return dest


def _move_slide(prs, slide, new_index: int) -> None:
    lst = prs.slides._sldIdLst
    cur = prs.slides.index(slide)
    el = list(lst)[cur]
    lst.remove(el)
    lst.insert(new_index, el)


def _delete_slide(prs, slide) -> None:
    idx = prs.slides.index(slide)
    lst = prs.slides._sldIdLst
    el = list(lst)[idx]
    rid = el.get(qn("r:id"))
    lst.remove(el)
    try:
        prs.part.drop_rel(rid)                       # so the unused slide part is dropped on save
    except Exception:
        pass


def _apply_order(prs, smap: dict, all_slides: list, tag_slides: dict[str, list]) -> bool:
    """Reorder the REAL slides in the file according to the map's `order`.

    Runs LAST — after images are placed, missing places cloned and extras deleted —
    so all that is left is reordering `sldIdLst`. Cloned slides follow the tag that produced them;
    standalone slides (cover · section · manually assembled) follow their own block.

    Slides not in `order` are pushed to the end, KEEPING their relative
    order — better extra at the end than vanished.
    """
    order = smap.get("order") or slidemap.derive_order(smap)
    if not order:
        return False

    current = list(prs.slides)
    els = list(prs.slides._sldIdLst)
    by_id = {id(s): els[i] for i, s in enumerate(current)}

    seq: list = []
    seen: set[int] = set()

    def push(s) -> None:
        if s is None:
            return
        k = id(s)
        if k in by_id and k not in seen:
            seen.add(k)
            seq.append(s)

    for blk in order:
        if blk.get("kind") == "tag":
            for s in tag_slides.get(blk.get("id")) or []:
                push(s)
        else:
            try:
                no = int(blk.get("no"))
            except (TypeError, ValueError):
                continue
            if 1 <= no <= len(all_slides):
                push(all_slides[no - 1])
    for s in current:
        push(s)

    if [id(s) for s in seq] == [id(s) for s in current]:
        return False
    lst = prs.slides._sldIdLst
    for el in els:
        lst.remove(el)
    for s in seq:
        lst.append(by_id[id(s)])
    return True


def _norm_box(r: dict, slide_w: int, slide_h: int) -> dict[str, int]:
    """Convert a 0..1 ratio frame (dragged by the user in the builder) to EMU.

    Stored as ratios rather than EMU so a template of another size still places it correctly.
    """
    x = max(0.0, min(1.0, float(r.get("x", 0))))
    y = max(0.0, min(1.0, float(r.get("y", 0))))
    w = max(0.01, min(1.0 - x, float(r.get("w", 1))))
    h = max(0.01, min(1.0 - y, float(r.get("h", 1))))
    return {"x": int(x * slide_w), "y": int(y * slide_h),
            "cx": int(w * slide_w), "cy": int(h * slide_h)}


def _fit(px_w: int, px_h: int, box: dict[str, int], align: str = "top",
         min_top: int = 0) -> tuple[int, int, int, int]:
    """Shrink the image to fit the frame, KEEPING ASPECT RATIO. No distortion, no overflow.

    Horizontally always centered. Vertically TOP-aligned by default: table images are usually much
    shorter than the frame; centered, the table floats mid-slide with a large gap
    below the title.
    """
    if px_w <= 0 or px_h <= 0:
        return box["x"], box["y"], box["cx"], box["cy"]
    scale = min(box["cx"] / px_w, box["cy"] / px_h)
    w, h = int(px_w * scale), int(px_h * scale)
    x = box["x"] + (box["cx"] - w) // 2
    y = box["y"] if align == "top" else box["y"] + (box["cy"] - h) // 2
    # Some frames in the original deck start above the title's bottom edge (the author
    # dragged the image over it). Clamp so an image never covers the header bar.
    y = max(y, min_top)
    return x, y, w, h


def _set_title(slide, text: str) -> bool:
    """Overwrite the slide title, KEEPING its formatting (font size, red color, font).

    Does not use `text_frame.text = …` because that wipes all runs and the slide loses
    the template's formatting.
    """
    title = slide.shapes.title
    if title is None or not text:
        return False
    tf = title.text_frame
    para = tf.paragraphs[0]
    if para.runs:
        para.runs[0].text = text
        for r in para.runs[1:]:
            r._r.getparent().remove(r._r)
    else:
        para.add_run().text = text
    for extra in tf.paragraphs[1:]:
        extra._p.getparent().remove(extra._p)
    return True


def _add_body(slide, x: int, y: int, cx: int, cy: int, lines: list[str]) -> None:
    """User-written text SHOWN ON the slide (unlike speaker notes).

    One bullet per line. Font size shrinks with the line count so the box does not overflow.
    """
    box = slide.shapes.add_textbox(x, y, cx, max(cy, Pt(24)))
    tf = box.text_frame
    tf.word_wrap = True
    tf.vertical_anchor = MSO_ANCHOR.TOP
    size = Pt(16) if len(lines) <= 3 else (Pt(14) if len(lines) <= 6 else Pt(12))

    for i, line in enumerate(lines):
        para = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        para.space_after = Pt(4)
        run = para.add_run()
        run.text = ("• " + line) if len(lines) > 1 else line
        run.font.size = size
        run.font.name = BODY_FONT
        run.font.color.rgb = BODY_COLOR


def _set_notes(slide, item: dict, manifest: dict) -> None:
    """User notes + a trace line: where this slide came from."""
    src = item.get("source") or {}
    lines = [item.get("title") or ""]
    if item.get("note"):
        lines.append(item["note"])
    scope = "{rows} rows".format(rows=src.get("rows", "?"))
    if src.get("cols"):
        scope += " × {cols} columns".format(cols=src["cols"])
    if src.get("cropped"):
        # Deck readers must know this table is only PART of the source table.
        scope += " — cropped, not the full table"
    lines.append(
        "— Source: tab {tab} · {flt} · {scope} · period {week}".format(
            tab=src.get("tab", "?"), flt=src.get("filter", "?"),
            scope=scope, week=manifest.get("week", "?"),
        )
    )
    lines.append(
        "— Generated automatically {ts} · builder {v}".format(
            ts=datetime.now().strftime("%d.%m.%Y %H:%M"),
            v=manifest.get("builder_version", "?"),
        )
    )
    slide.notes_slide.notes_text_frame.text = "\n".join(x for x in lines if x)


def _update_cover(prs, manifest: dict, cover_no: int) -> bool:
    """Update the report period line on the cover: «MTD (01.07 – 31.07) & YTD 2026»."""
    period = manifest.get("period") or {}
    start, end = period.get("start"), period.get("end")
    if not (start and end) or cover_no < 1 or cover_no > len(prs.slides._sldIdLst):
        return False
    try:
        d1, d2 = datetime.fromisoformat(start), datetime.fromisoformat(end)
    except ValueError:
        return False
    new = f"MTD ({d1:%d.%m} – {d2:%d.%m}) & YTD {d2:%Y}"
    slide = list(prs.slides)[cover_no - 1]
    for shp in slide.shapes:
        if not shp.has_text_frame:
            continue
        for para in shp.text_frame.paragraphs:
            for run in para.runs:
                if "MTD" in run.text and "YTD" in run.text:
                    run.text = new
                    return True
    return False


# ── Assemble deck ────────────────────────────────────────────────────────────
def assemble(manifest: dict, images: dict[str, bytes]) -> tuple[bytes, dict]:
    smap = slide_map()
    tags_cfg = smap["tags"]
    prs = Presentation(str(TEMPLATE_PPTX))
    all_slides = list(prs.slides)

    def slide_at(no: int):
        return all_slides[no - 1] if 1 <= no <= len(all_slides) else None

    # Group images by tag, keeping the order the user set in the builder.
    by_tag: dict[str, list[dict]] = {}
    unmapped: list[str] = []
    for item in manifest.get("slides", []):
        tag = item.get("tag") or ""
        if tag not in tags_cfg:
            if tag and tag not in unmapped:
                unmapped.append(tag)
            continue
        by_tag.setdefault(tag, []).append(item)

    written = cloned = bodies = titled = custom = blocks_total = 0
    used: set[int] = set()
    placed: list[dict] = []
    # The REAL slides of each tag, in the order images were placed (including cloned
    # slides). `_apply_order` needs this so the whole group moves together when reordering.
    tag_slides: dict[str, list] = {}

    for tag, items in by_tag.items():
        cfg = tags_cfg[tag]
        slots: list[int] = cfg["slides"]
        frames: dict[str, dict] = cfg.get("frames", {})
        default_frame = smap["default_frame"]
        last = None

        # Snapshot the last slot while still clean — the clone source if images exceed the places.
        anchor_no = slots[-1]
        anchor = slide_at(anchor_no)
        anchor_snap = _snapshot(anchor) if anchor is not None else []
        anchor_layout = anchor.slide_layout if anchor is not None else None

        for i, item in enumerate(items):
            if i < len(slots):
                no = slots[i]
                target = slide_at(no)
                frame = frames.get(str(no), default_frame)
            else:                                    # out of places → clone the group's last slide
                if anchor_layout is None:
                    continue
                no = anchor_no
                target = _clone_slide(prs, anchor_layout, anchor_snap)
                frame = frames.get(str(anchor_no), default_frame)
                _move_slide(prs, target, prs.slides.index(last) + 1)
                cloned += 1
            if target is None:
                continue

            data = images.get(item.get("file", ""))
            if data is None:
                continue

            # Text boxes: the new form is `blocks` (several boxes, each with its own
            # position). Old drafts only have `body` + `layout.body` — still readable.
            raw_blocks = item.get("blocks")
            layout = item.get("layout") or None
            if raw_blocks is None:
                raw_blocks = [{"lines": item.get("body") or [],
                               "box": (layout or {}).get("body")}]
            text_blocks = []
            for blk in raw_blocks:
                ls = [str(s).strip() for s in (blk.get("lines") or []) if str(s).strip()]
                if ls:
                    text_blocks.append({"lines": ls, "box": blk.get("box")})
            lines = text_blocks[0]["lines"] if text_blocks else []
            px = item.get("px") or {}

            if layout and layout.get("img"):
                # The user dragged the layout themselves → place it EXACTLY there, no auto alignment.
                box = _norm_box(layout["img"], prs.slide_width, prs.slide_height)
                x, y, w, h = _fit(int(px.get("w", 0)), int(px.get("h", 0)), box, "middle", 0)
                custom += 1
            else:
                # Automatic layout: with text, reserve room at the bottom of the frame and shrink the image.
                img_frame = frame
                if lines:
                    need = min(int(frame["cy"] * 0.45), 320000 * len(lines) + 200000)
                    img_frame = dict(frame, cy=max(frame["cy"] - need, int(frame["cy"] * 0.40)))
                x, y, w, h = _fit(int(px.get("w", 0)), int(px.get("h", 0)), img_frame,
                                  smap.get("picture_align", "top"),
                                  int(smap.get("min_top", 0)))
            target.shapes.add_picture(io.BytesIO(data), x, y, w, h)

            # The first text box without its own position goes right below the image; following
            # boxes stack further down, one gap apart.
            auto_y = y + h + BODY_GAP
            for bi, blk in enumerate(text_blocks):
                if blk.get("box"):
                    b = _norm_box(blk["box"], prs.slide_width, prs.slide_height)
                    tb_x, tb_y, tb_cx, tb_cy = b["x"], b["y"], b["cx"], b["cy"]
                else:
                    tb_x = max(frame["x"], 0) + BODY_MARGIN
                    tb_cx = min(frame["cx"], prs.slide_width) - 2 * BODY_MARGIN
                    tb_y = auto_y
                    tb_cy = max(frame["y"] + frame["cy"] - tb_y, 400000)
                    auto_y = tb_y + 320000 * len(blk["lines"]) + BODY_GAP
                if tb_y + tb_cy > prs.slide_height:          # do not overflow the slide bottom
                    tb_cy = max(prs.slide_height - tb_y - 100000, 300000)
                _add_body(target, tb_x, tb_y, max(tb_cx, 1000000), tb_cy, blk["lines"])
            if text_blocks:
                bodies += 1
                blocks_total += len(text_blocks)

            # Title: prefer the one the user wrote for this image, then
            # the group name edited in «⚙ Edit deck» (stored in `titles`). Both
            # empty → keep the template title.
            title = str(item.get("slide_title") or "").strip()
            if not title:
                title = str((smap.get("titles") or {}).get(str(no)) or "").strip()
            if _set_title(target, title):
                titled += 1
            _set_notes(target, item, manifest)
            used.add(id(target))
            last = target
            written += 1
            tag_slides.setdefault(tag, []).append(target)
            # The slide number is fixed after deleting extras and reordering — for now
            # keep the slide object itself.
            placed.append({"tag": tag, "_slide": target,
                           "title": item.get("title", "")})

    # Unused slots → delete (empty slots, not hand-authored content).
    empty: list = []
    if smap.get("drop_empty_slots", True):
        for tag, cfg in tags_cfg.items():
            for no in cfg["slides"]:
                s = slide_at(no)
                if s is not None and id(s) not in used:
                    empty.append(s)
        for s in sorted(empty, key=lambda s: prs.slides.index(s), reverse=True):
            _delete_slide(prs, s)

    # Reorder BEFORE updating the cover: `_update_cover` finds the cover by its slide number
    # in the map, and `order` always forces the cover to the front of the deck.
    reordered = _apply_order(prs, smap, all_slides, tag_slides)
    cover_updated = _update_cover(prs, manifest, int(smap.get("cover_slide", 1)))

    # Final slide numbers, after deleting extras and reordering.
    index_of = {id(s): i + 1 for i, s in enumerate(prs.slides)}
    for p in placed:
        p["slide"] = index_of.get(id(p.pop("_slide")), 0)

    buf = io.BytesIO()
    prs.save(buf)

    report = {
        "slides_written": written,
        "slides_cloned": cloned,
        "slides_with_body": bodies,
        "text_blocks": blocks_total,
        "titles_overridden": titled,
        "custom_layout": custom,
        "slides_dropped": len(empty),
        "slides_total": len(prs.slides._sldIdLst),
        "template_untouched": sorted(set(smap.get("manual_slides", [])) | set(smap.get("keep_slides", []))),
        "unmapped_tags": unmapped,
        "reordered": reordered,
        "cover_updated": cover_updated,
        "placed": placed,
    }
    return buf.getvalue(), report

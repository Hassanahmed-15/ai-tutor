#!/usr/bin/env python3
"""High-resolution PDF rendering and OCR-verified figure cropping."""

from __future__ import annotations

import argparse
import base64
import json
import math
import os
import sys
from pathlib import Path
from typing import TYPE_CHECKING, Any

import fitz

# cv2, numpy and pytesseract are imported LAZILY, inside the functions that use them.
#
# Only the cropping/OCR path (ink_mask and below) touches them; `render` and `thumbs` need nothing
# but fitz. Importing them at module scope meant every thumbnail spawn — the one call on the
# latency-critical first-paint path — paid to load OpenCV and Tesseract and then never used either.
# Measured on this machine: fitz alone 0.08s, the other three 0.19s on top, per spawn, and a spawn
# happens per request.
#
# `from __future__ import annotations` above keeps the `np.ndarray` annotations below valid without
# importing numpy, since they are then never evaluated at runtime.
if TYPE_CHECKING:
    import numpy as np


def _load_cv():
    """cv2, numpy and pytesseract, imported on first use. See the note above."""
    import cv2
    import numpy as np
    import pytesseract

    # The same Tesseract the Node side uses (lib/ocrLayout.ts TESSERACT_BINARY): on Windows the installer
    # does not put it on PATH, and without it every word-growth pass of the cropper is skipped silently.
    binary = os.environ.get("TESSERACT_BINARY")
    if binary:
        pytesseract.pytesseract.tesseract_cmd = binary

    return cv2, np, pytesseract


def clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=True), encoding="utf-8")


# A page's pixels are capped by size, not only by DPI. The MIT deep-learning deck is laid out on
# 3628 x 2041 pt pages (a 50-inch canvas): at 400 DPI that is a 20,000 px image, which the vision
# model refused, so a whole slide deck read as "nothing could be read". A Letter page at 400 DPI
# is 4400 px on its long side; nothing is rendered larger than that, or than 1600 px for the model.
MAX_RENDER_SIDE = 4400
MAX_VISION_SIDE = 1600


def page_scale(page: Any, dpi: int, max_side: int) -> float:
    longest = max(float(page.rect.width), float(page.rect.height), 1.0)
    return min(dpi / 72.0, max_side / longest)


def write_vision_image(page: Any, output_dir: Path, index: int, dpi: int) -> dict[str, Any]:
    """Render the SECOND, much smaller copy of the page that gets sent to the lecture model.

    Two sizes, one document open. The 400 DPI raster exists so a cropped figure is still sharp when
    it is blown up on a board; a vision model never sees that detail, because it rescales anything
    it is given down to a 768px short edge before tiling it. Sending the big one would cost the same
    tokens, transfer ~1.2 MB a page, and be thrown away on arrival.

    JPEG rather than PNG for the same reason: a photograph of a page compresses roughly ten times
    better than it does losslessly, and the model is reading glyph shapes, not pixel values.
    Falls back to PNG when this build of PyMuPDF cannot encode JPEG, because a slightly larger
    image is a far better outcome than no image at all.
    """
    scale = page_scale(page, dpi, MAX_VISION_SIDE)
    pixmap = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False, colorspace=fitz.csRGB)
    try:
        data = pixmap.tobytes("jpeg", jpg_quality=78)
        name = f"vision-{index + 1}.jpg"
        mime = "image/jpeg"
    except Exception:
        data = pixmap.tobytes("png")
        name = f"vision-{index + 1}.png"
        mime = "image/png"
    (output_dir / name).write_bytes(data)
    return {
        "visionPath": name,
        "visionMime": mime,
        "visionWidth": pixmap.width,
        "visionHeight": pixmap.height,
    }


def render_pdf(input_path: Path, output_dir: Path, dpi: int, vision_dpi: int = 0, only_pages: set[int] | None = None) -> None:
    """Rasterise the document. With `only_pages` (1-based), only those pages are rasterised — a
    long document's other pages still report their text, which costs nothing, but not an image."""
    document = fitz.open(input_path)
    pages: list[dict[str, Any]] = []

    for index, page in enumerate(document):
        scale = page_scale(page, dpi, MAX_RENDER_SIDE)
        matrix = fitz.Matrix(scale, scale)
        rasterise = only_pages is None or (index + 1) in only_pages
        output_path = output_dir / f"page-{index + 1}.png"
        if rasterise:
            pixmap = page.get_pixmap(matrix=matrix, alpha=False, colorspace=fitz.csRGB)
            pixmap.save(output_path)
            pixel_width, pixel_height = pixmap.width, pixmap.height
        else:
            pixel_width = int(round(page.rect.width * scale))
            pixel_height = int(round(page.rect.height * scale))

        vision: dict[str, Any] = {}
        if vision_dpi > 0 and rasterise:
            try:
                vision = write_vision_image(page, output_dir, index, vision_dpi)
            except Exception:
                # The lecture can still be written from text and crops alone; losing the whole
                # render because one page would not re-rasterise is the worse trade.
                vision = {}

        spans: list[dict[str, Any]] = []
        text_dict = page.get_text("dict", flags=fitz.TEXTFLAGS_TEXT)
        for block in text_dict.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    # Zero-width characters are not text. The space a span ends or starts with is kept as a
                    # flag: a word printed in its own span (a bold, coloured key word) touches its neighbours,
                    # and without it "The " + "gold foil" was read as "Thegold foil" (2026-11-25).
                    raw = str(span.get("text", "")).replace("​", "").replace("﻿", "").replace("⁠", "")
                    text = raw.strip()
                    bbox = span.get("bbox", [0, 0, 0, 0])
                    if not text or len(bbox) != 4:
                        continue
                    x0, y0, x1, y1 = [float(value) for value in bbox]
                    spans.append(
                        {
                            "text": text,
                            "x": x0,
                            "top": y0,
                            "width": max(1.0, x1 - x0),
                            "height": max(1.0, y1 - y0),
                            "fontSize": max(1.0, float(span.get("size", y1 - y0))),
                            "fontName": str(span.get("font", "")),
                            "spaceBefore": raw[:1].isspace(),
                            "spaceAfter": raw[-1:].isspace(),
                        }
                    )

        pages.append(
            {
                "pageNumber": index + 1,
                "path": output_path.name if rasterise else None,
                "width": pixel_width,
                "height": pixel_height,
                "pageWidth": float(page.rect.width),
                "pageHeight": float(page.rect.height),
                "text": " ".join(span["text"] for span in spans),
                "spans": spans,
                **vision,
            }
        )

    write_json(output_dir / "manifest.json", {"dpi": dpi, "pages": pages})


def stream_thumbnails(input_path: Path, dpi: int) -> None:
    """Render page previews and emit each one as NDJSON the moment it is ready.

    WHY THIS EXISTS SEPARATELY FROM render_pdf. The page picker used to wait for render_pdf to
    rasterise the WHOLE document, write every PNG to disk, write a manifest, hand it all back to
    Node, and only then base64 the lot into one JSON response. Nothing appeared on screen until
    the last page of the last file was done, so a twenty-page upload showed a spinner for the
    entire time even though page one was ready almost immediately.

    Rendering was never the slow part — measured at 0.66s for twenty pages at 150 DPI, of which
    0.55s is PNG encoding. The cost was structural: 5.3 MB of PNG becomes 7.0 MB of base64 in a
    single response that cannot start until it is complete. Emitting one JSON line per page lets
    the browser paint page one while the rest are still encoding, which is the whole difference
    between "slow" and "fast" here regardless of the total bytes.

    Base64 is written inline rather than to temp files: the caller needs a data URI anyway, and a
    file round-trip would add an unlink-per-page for no benefit.
    """
    document = fitz.open(input_path)

    # A count-first line lets the client build the right number of placeholders before any image
    # arrives, so the page list does not grow and reflow underneath the reader.
    sys.stdout.write(json.dumps({"type": "count", "pageCount": document.page_count}) + "\n")
    sys.stdout.flush()

    for index, page in enumerate(document):
        # A preview never needs more than 1400 px, however large the page's canvas.
        scale = page_scale(page, dpi, 1400)
        pixmap = page.get_pixmap(matrix=fitz.Matrix(scale, scale), alpha=False, colorspace=fitz.csRGB)
        png = pixmap.tobytes("png")
        text = page.get_text("text", flags=fitz.TEXTFLAGS_TEXT) or ""
        sys.stdout.write(
            json.dumps(
                {
                    "type": "page",
                    "pageNumber": index + 1,
                    "width": pixmap.width,
                    "height": pixmap.height,
                    "pageWidth": float(page.rect.width),
                    "pageHeight": float(page.rect.height),
                    "excerpt": " ".join(text.split())[:140],
                    "png": base64.b64encode(png).decode("ascii"),
                }
            )
            + "\n"
        )
        # Without this the lines sit in Python's buffer and arrive in one burst at exit, which is
        # exactly the all-at-once behaviour this function exists to avoid.
        sys.stdout.flush()


def ink_mask(image: np.ndarray) -> np.ndarray:
    cv2, np, pytesseract = _load_cv()
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    return (gray < 245).astype(np.uint8)


def edge_ink_ratio(mask: np.ndarray, edge: str) -> float:
    cv2, np, pytesseract = _load_cv()
    height, width = mask.shape[:2]
    band = max(2, round(min(width, height) * 0.006))
    if edge == "left":
        region = mask[:, :band]
    elif edge == "right":
        region = mask[:, max(0, width - band) :]
    elif edge == "top":
        region = mask[:band, :]
    else:
        region = mask[max(0, height - band) :, :]
    return float(np.count_nonzero(region)) / max(1, region.size)


def ocr_edge_risks(image: np.ndarray) -> set[str]:
    cv2, np, pytesseract = _load_cv()
    risks: set[str] = set()
    height, width = image.shape[:2]
    try:
        data = pytesseract.image_to_data(
            image,
            output_type=pytesseract.Output.DICT,
            config="--psm 11",
        )
    except Exception:
        return risks

    margin_x = max(8, round(width * 0.025))
    margin_y = max(8, round(height * 0.025))
    for index, text in enumerate(data.get("text", [])):
        if not str(text).strip():
            continue
        confidence = float(data.get("conf", ["-1"])[index])
        if confidence < 15:
            continue
        x = int(data["left"][index])
        y = int(data["top"][index])
        w = int(data["width"][index])
        h = int(data["height"][index])
        if x <= margin_x:
            risks.add("left")
        if x + w >= width - margin_x:
            risks.add("right")
        if y <= margin_y:
            risks.add("top")
        if y + h >= height - margin_y:
            risks.add("bottom")
    return risks


def clip_out_text(
    box: tuple[int, int, int, int],
    region: tuple[int, int, int, int],
    text_boxes_px: list[tuple[int, int, int, int]],
) -> tuple[int, int, int, int]:
    """The crop with every prose box it overlaps — but the detected figure does not — cut back out: the edge on
    that box's side moves just past it. Never inside the figure's own region."""
    x0, y0, x1, y1 = box
    rx0, ry0, rx1, ry1 = region
    for tx0, ty0, tx1, ty1 in text_boxes_px:
        if min(x1, tx1) <= max(x0, tx0) or min(y1, ty1) <= max(y0, ty0):
            continue  # does not touch the crop
        if min(rx1, tx1) > max(rx0, tx0) and min(ry1, ty1) > max(ry0, ty0):
            continue  # overlaps the figure itself: its writing, kept
        if ty1 <= ry0 + 2:
            y0 = max(y0, min(ry0, ty1 + 2))
        elif ty0 >= ry1 - 2:
            y1 = min(y1, max(ry1, ty0 - 2))
        elif tx1 <= rx0 + 2:
            x0 = max(x0, min(rx0, tx1 + 2))
        elif tx0 >= rx1 - 2:
            x1 = min(x1, max(rx1, tx0 - 2))
    return x0, y0, x1, y1


def strip_hits_text(
    strip: tuple[int, int, int, int],
    text_boxes_px: list[tuple[int, int, int, int]],
) -> bool:
    """True if the [x0,y0,x1,y1] strip we're about to grow into meaningfully overlaps body text.
    Used to stop a figure crop from swallowing an adjacent paragraph. A figure's OWN internal labels
    are inside the box already, so they never appear in an outward growth strip."""
    cv2, np, pytesseract = _load_cv()
    sx0, sy0, sx1, sy1 = strip
    strip_area = max(1, (sx1 - sx0) * (sy1 - sy0))
    for tx0, ty0, tx1, ty1 in text_boxes_px:
        ox = max(0, min(sx1, tx1) - max(sx0, tx0))
        oy = max(0, min(sy1, ty1) - max(sy0, ty0))
        if ox * oy > strip_area * 0.12:
            return True
    return False


def expand_box_until_clear(
    page: np.ndarray,
    box: tuple[int, int, int, int],
    text_boxes_px: list[tuple[int, int, int, int]] | None = None,
) -> tuple[int, int, int, int]:
    cv2, np, pytesseract = _load_cv()
    page_height, page_width = page.shape[:2]
    x0, y0, x1, y1 = box
    step_x = max(24, round(page_width * 0.028))
    step_y = max(24, round(page_height * 0.020))
    text_boxes_px = text_boxes_px or []

    for _ in range(6):
        crop = page[y0:y1, x0:x1]
        if crop.size == 0:
            break
        mask = ink_mask(crop)
        risks: set[str] = set()
        if edge_ink_ratio(mask, "left") > 0.025:
            risks.add("left")
        if edge_ink_ratio(mask, "right") > 0.025:
            risks.add("right")
        if edge_ink_ratio(mask, "top") > 0.025:
            risks.add("top")
        if edge_ink_ratio(mask, "bottom") > 0.025:
            risks.add("bottom")
        before = (x0, y0, x1, y1)
        # Grow toward figure ink, but NEVER across body text: if the strip we'd add is mostly a text
        # region, the ink at that edge is a neighbouring paragraph, not the figure — leave it out.
        if "left" in risks and x0 > 0 and not strip_hits_text((max(0, x0 - step_x), y0, x0, y1), text_boxes_px):
            x0 = max(0, x0 - step_x)
        if "right" in risks and x1 < page_width and not strip_hits_text((x1, y0, min(page_width, x1 + step_x), y1), text_boxes_px):
            x1 = min(page_width, x1 + step_x)
        if "top" in risks and y0 > 0 and not strip_hits_text((x0, max(0, y0 - step_y), x1, y0), text_boxes_px):
            y0 = max(0, y0 - step_y)
        if "bottom" in risks and y1 < page_height and not strip_hits_text((x0, y1, x1, min(page_height, y1 + step_y)), text_boxes_px):
            y1 = min(page_height, y1 + step_y)
        if before == (x0, y0, x1, y1):
            break

    # OCR is intentionally bounded to two checks. Edge ink handles inexpensive iterative growth;
    # OCR then catches words whose glyphs do not physically touch the border.
    # A word cut at the edge is grown toward — but, as above, never across the page's prose: with Tesseract
    # installed this pass ran for the first time and could swallow the paragraph beside a figure (2026-11-25).
    # The prose boxes no longer include a figure's own labels (lib/pdfFigureBox.ts), so those are still reached.
    for _ in range(2):
        crop = page[y0:y1, x0:x1]
        risks = ocr_edge_risks(crop)
        before = (x0, y0, x1, y1)
        if "left" in risks and x0 > 0 and not strip_hits_text((max(0, x0 - step_x), y0, x0, y1), text_boxes_px):
            x0 = max(0, x0 - step_x)
        if "right" in risks and x1 < page_width and not strip_hits_text((x1, y0, min(page_width, x1 + step_x), y1), text_boxes_px):
            x1 = min(page_width, x1 + step_x)
        if "top" in risks and y0 > 0 and not strip_hits_text((x0, max(0, y0 - step_y), x1, y0), text_boxes_px):
            y0 = max(0, y0 - step_y)
        if "bottom" in risks and y1 < page_height and not strip_hits_text((x0, y1, x1, min(page_height, y1 + step_y)), text_boxes_px):
            y1 = min(page_height, y1 + step_y)
        if before == (x0, y0, x1, y1):
            break
    return x0, y0, x1, y1


def trim_whitespace(image: np.ndarray) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    cv2, np, pytesseract = _load_cv()
    mask = ink_mask(image)
    points = cv2.findNonZero(mask)
    if points is None:
        return image, (0, 0, image.shape[1], image.shape[0])
    x, y, width, height = cv2.boundingRect(points)
    padding = max(16, round(min(image.shape[:2]) * 0.018))
    x0 = max(0, x - padding)
    y0 = max(0, y - padding)
    x1 = min(image.shape[1], x + width + padding)
    y1 = min(image.shape[0], y + height + padding)
    return image[y0:y1, x0:x1], (x0, y0, x1, y1)


def deskew(image: np.ndarray) -> np.ndarray:
    cv2, np, pytesseract = _load_cv()
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    coords = np.column_stack(np.where(gray < 220))[:, ::-1]
    if len(coords) < 80:
        return image
    angle = cv2.minAreaRect(coords)[-1]
    if angle < -45:
        angle = 90 + angle
    angle = -float(angle)
    if abs(angle) < 0.25 or abs(angle) > 3.0:
        return image
    height, width = image.shape[:2]
    matrix = cv2.getRotationMatrix2D((width / 2, height / 2), angle, 1.0)
    return cv2.warpAffine(
        image,
        matrix,
        (width, height),
        flags=cv2.INTER_CUBIC,
        borderMode=cv2.BORDER_CONSTANT,
        borderValue=(255, 255, 255),
    )


def clean_image(image: np.ndarray) -> np.ndarray:
    cv2, np, pytesseract = _load_cv()
    image = deskew(image)
    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
    lightness, a, b = cv2.split(lab)
    if float(np.std(lightness)) < 48:
        clahe = cv2.createCLAHE(clipLimit=1.35, tileGridSize=(8, 8))
        lightness = clahe.apply(lightness)
        image = cv2.cvtColor(cv2.merge((lightness, a, b)), cv2.COLOR_LAB2BGR)
    blurred = cv2.GaussianBlur(image, (0, 0), 0.7)
    return cv2.addWeighted(image, 1.16, blurred, -0.16, 0)


def text_boxes_to_pixels(
    raw_boxes: list[dict[str, Any]] | None,
    page_width: int,
    page_height: int,
) -> list[tuple[int, int, int, int]]:
    """Normalized text rectangles -> pixel boxes, so expansion never crosses body text."""
    cv2, np, pytesseract = _load_cv()
    text_boxes_px: list[tuple[int, int, int, int]] = []
    for tb in raw_boxes or []:
        try:
            tx = clamp(float(tb.get("x", 0)), 0, 1)
            ty = clamp(float(tb.get("y", 0)), 0, 1)
            tw = clamp(float(tb.get("width", 0)), 0, 1)
            th = clamp(float(tb.get("height", 0)), 0, 1)
        except (TypeError, ValueError):
            continue
        if tw <= 0 or th <= 0:
            continue
        text_boxes_px.append((
            math.floor(tx * page_width),
            math.floor(ty * page_height),
            math.ceil((tx + tw) * page_width),
            math.ceil((ty + th) * page_height),
        ))
    return text_boxes_px


def crop_one_page(
    page_path: Path,
    regions: list[dict[str, Any]],
    raw_text_boxes: list[dict[str, Any]] | None,
    output_dir: Path,
    name_prefix: str,
    page_index: int,
) -> list[dict[str, Any]]:
    """Every crop for ONE page image. Named by prefix so several pages can share an output dir."""
    cv2, np, pytesseract = _load_cv()
    page = cv2.imread(str(page_path), cv2.IMREAD_COLOR)
    if page is None:
        raise RuntimeError(f"Could not read page image: {page_path}")
    page_height, page_width = page.shape[:2]
    text_boxes_px = text_boxes_to_pixels(raw_text_boxes, page_width, page_height)
    crops: list[dict[str, Any]] = []

    for index, region in enumerate(regions):
        x = clamp(float(region.get("x", 0)), 0, 1)
        y = clamp(float(region.get("y", 0)), 0, 1)
        width = clamp(float(region.get("width", 0)), 0, 1)
        height = clamp(float(region.get("height", 0)), 0, 1)
        padding_x = max(20, round(page_width * 0.018))
        padding_y = max(20, round(page_height * 0.014))
        x0 = max(0, math.floor(x * page_width) - padding_x)
        y0 = max(0, math.floor(y * page_height) - padding_y)
        x1 = min(page_width, math.ceil((x + width) * page_width) + padding_x)
        y1 = min(page_height, math.ceil((y + height) * page_height) + padding_y)
        x0, y0, x1, y1 = expand_box_until_clear(page, (x0, y0, x1, y1), text_boxes_px)
        # The padding above may reach into the paragraph beside the figure (a neuron figure's crop carried half
        # a line of body text, re-test 2026-11-25): any prose box the crop overlaps but the figure itself does
        # not is cut back out, edge by edge. The figure's own labels are not prose boxes (lib/pdfFigureBox.ts).
        region_px = (
            math.floor(x * page_width),
            math.floor(y * page_height),
            math.ceil((x + width) * page_width),
            math.ceil((y + height) * page_height),
        )
        x0, y0, x1, y1 = clip_out_text((x0, y0, x1, y1), region_px, text_boxes_px)
        crop = page[y0:y1, x0:x1]
        crop, trim = trim_whitespace(crop)
        tx0, ty0, tx1, ty1 = trim
        x0 += tx0
        y0 += ty0
        x1 = x0 + (tx1 - tx0)
        y1 = y0 + (ty1 - ty0)
        crop = clean_image(crop)
        output_path = output_dir / f"{name_prefix}{index + 1}.png"
        cv2.imwrite(str(output_path), crop, [cv2.IMWRITE_PNG_COMPRESSION, 3])
        crops.append(
            {
                "index": index,
                "pageIndex": page_index,
                "path": output_path.name,
                "width": int(crop.shape[1]),
                "height": int(crop.shape[0]),
                "bbox": {
                    "x": x0 / page_width,
                    "y": y0 / page_height,
                    "width": (x1 - x0) / page_width,
                    "height": (y1 - y0) / page_height,
                },
                "ocrVerified": True,
            }
        )

    return crops


def crop_regions(page_path: Path | None, regions_path: Path, output_dir: Path) -> None:
    """Crop one page, or every page of a document, from a single process.

    ONE SPAWN, NOT ONE PER PAGE. Importing cv2, fitz, numpy and pytesseract costs ~1.4s, and the
    route used to pay that once per page — about twelve seconds of pure interpreter start-up on a
    nine-page upload, for work that is milliseconds once the modules are loaded.

    Both manifest shapes are accepted. `{"pages": [...]}` is the batched form; the older
    `{"regions": [...]}` with a `--page` argument still works, so any caller that has not been
    moved over keeps functioning rather than failing on an unrecognised key.
    """
    cv2, np, pytesseract = _load_cv()
    raw = json.loads(regions_path.read_text(encoding="utf-8"))
    crops: list[dict[str, Any]] = []

    if isinstance(raw.get("pages"), list):
        for page_index, job in enumerate(raw["pages"]):
            image = job.get("path")
            if not image:
                continue
            crops.extend(
                crop_one_page(
                    regions_path.parent / str(image),
                    job.get("regions", []) or [],
                    job.get("textBoxes"),
                    output_dir,
                    f"crop-p{page_index}-",
                    page_index,
                )
            )
    else:
        if page_path is None:
            raise RuntimeError("Single-page crop needs --page.")
        crops = crop_one_page(
            page_path, raw.get("regions", []) or [], raw.get("textBoxes"), output_dir, "crop-", 0
        )

    write_json(output_dir / "crops.json", {"crops": crops})


def _order_corners(points):
    """Four corners as top-left, top-right, bottom-right, bottom-left."""
    cv2, np, pytesseract = _load_cv()
    pts = np.array(points, dtype="float32").reshape(4, 2)
    s = pts.sum(axis=1)
    d = np.diff(pts, axis=1).reshape(4)
    return np.array([pts[np.argmin(s)], pts[np.argmin(d)], pts[np.argmax(s)], pts[np.argmax(d)]], dtype="float32")


def _page_outline(image):
    """The photographed page's four corners in `image` pixels, or None when no clear page edge is found.
    The largest convex four-sided outline covering 25-98% of the photo (a page photographed on a desk)."""
    cv2, np, pytesseract = _load_cv()
    height, width = image.shape[:2]
    scale = 1000.0 / max(height, width)
    small = cv2.resize(image, (max(1, int(width * scale)), max(1, int(height * scale)))) if scale < 1 else image.copy()
    scale = min(scale, 1.0)
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    gray = cv2.GaussianBlur(gray, (5, 5), 0)
    edges = cv2.Canny(gray, 50, 150)
    edges = cv2.dilate(edges, cv2.getStructuringElement(cv2.MORPH_RECT, (5, 5)), iterations=1)
    contours, _ = cv2.findContours(edges, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    area = small.shape[0] * small.shape[1]
    for contour in sorted(contours, key=cv2.contourArea, reverse=True)[:8]:
        peri = cv2.arcLength(contour, True)
        approx = cv2.approxPolyDP(contour, 0.02 * peri, True)
        share = cv2.contourArea(approx) / area
        if len(approx) == 4 and cv2.isContourConvex(approx) and 0.25 <= share <= 0.98:
            return approx.reshape(4, 2) / scale
    return None


def _focus_score(image) -> float:
    """How sharp a page's print is, whatever the page holds: the strongest second-derivative responses (|Laplacian|,
    99.5th percentile) per unit of the page's contrast, measured on a 1000 px copy of its inner 92 % (the page's own
    edge against the desk is not print). Calibrated 2026-12-03 on photographed pages blurred on purpose: ~95-125 sharp,
    ~51 at a slight blur, ~28 soft but readable once sharpened, <=20 too blurry for small print. Sparse and dense
    pages score alike (a plain variance of the Laplacian does not: a half-empty page reads as "blurry")."""
    cv2, np, pytesseract = _load_cv()
    height, width = image.shape[:2]
    my, mx = int(height * 0.04), int(width * 0.04)
    inner = image[my:height - my, mx:width - mx] if height > 50 and width > 50 else image
    h, w = inner.shape[:2]
    scale = 1000.0 / max(h, w)
    if scale < 1:
        inner = cv2.resize(inner, (max(1, int(w * scale)), max(1, int(h * scale))), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(inner, cv2.COLOR_BGR2GRAY).astype(np.float32)
    spread = float(np.percentile(gray, 99) - np.percentile(gray, 1)) + 1.0
    lap = np.abs(cv2.Laplacian(gray, cv2.CV_32F))
    return round(float(np.percentile(lap, 99.5)) / spread * 100.0, 1)


def _sharpen(image, focus: float):
    """Sharpened to undo the blur the focus score says is there (an unsharp mask on lightness only, so colours stay):
    the blur's width is estimated from the score (sigma_1000 ~= 30 / score, less the ~0.34 px a sharp print has) and
    the mask is that wide and that strong. A soft threshold leaves paper grain alone, so only real edges are lifted.
    Returns the image and the estimated blur in this image's pixels."""
    cv2, np, pytesseract = _load_cv()
    longest = max(image.shape[:2])
    sigma_1000 = float(np.sqrt(max(0.0, (30.0 / max(focus, 1.0)) ** 2 - 0.34 ** 2)))
    sigma = sigma_1000 * longest / 1000.0
    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
    l_channel, a_channel, b_channel = cv2.split(lab)
    lf = l_channel.astype(np.float32) / 255.0
    radius = max(1.0, sigma * 1.2)
    amount = 0.5 + min(2.0, sigma * 1.4)
    detail = lf - cv2.GaussianBlur(lf, (0, 0), radius)
    magnitude = np.abs(detail)
    detail = np.sign(detail) * np.maximum(0.0, magnitude - 0.012)
    out = np.clip((lf + amount * detail) * 255.0, 0, 255).astype(np.uint8)
    return cv2.cvtColor(cv2.merge((out, a_channel, b_channel)), cv2.COLOR_LAB2BGR), round(sigma, 2)


def _given_corners(text: str | None, width: int, height: int):
    """The student's own crop (the phone's or the computer's crop editor): 8 numbers, the corners as fractions of the
    photo (x, y each 0..1, any order). None when absent or not four sane points."""
    cv2, np, pytesseract = _load_cv()
    if not text:
        return None
    try:
        values = [float(v) for v in text.split(",")]
    except ValueError:
        return None
    if len(values) != 8 or any(not (-0.01 <= v <= 1.01) for v in values):
        return None
    pts = np.array(values, dtype="float32").reshape(4, 2)
    pts[:, 0] = np.clip(pts[:, 0], 0, 1) * (width - 1)
    pts[:, 1] = np.clip(pts[:, 1], 0, 1) * (height - 1)
    return pts


def _directional_focus(image):
    """The print's sharpness in its WEAKEST and strongest direction (second derivative along 12 directions, 99.5th
    percentile per unit of contrast, 1000 px copy of the inner 92 %). Hand shake leaves print sharp across the shake
    and smeared along it: the plain focus score stayed 30-50 on shaken pages nobody could read; the weakest direction
    does not (calibrated 2026-12-03 on realistic study photos, lib/capture/rules.ts photoProblem)."""
    cv2, np, pytesseract = _load_cv()
    height, width = image.shape[:2]
    my, mx = int(height * 0.04), int(width * 0.04)
    inner = image[my:height - my, mx:width - mx] if height > 50 and width > 50 else image
    h, w = inner.shape[:2]
    scale = 1000.0 / max(h, w)
    if scale < 1:
        inner = cv2.resize(inner, (max(1, int(w * scale)), max(1, int(h * scale))), interpolation=cv2.INTER_AREA)
    gray = cv2.GaussianBlur(cv2.cvtColor(inner, cv2.COLOR_BGR2GRAY).astype(np.float32), (0, 0), 0.7)
    spread = float(np.percentile(gray, 99) - np.percentile(gray, 1)) + 1.0
    ixx = cv2.Sobel(gray, cv2.CV_32F, 2, 0, ksize=3)
    iyy = cv2.Sobel(gray, cv2.CV_32F, 0, 2, ksize=3)
    ixy = cv2.Sobel(gray, cv2.CV_32F, 1, 1, ksize=3)
    values = []
    for t in np.deg2rad(np.arange(0, 180, 15)):
        c, sn = np.cos(t), np.sin(t)
        d = c * c * ixx + 2 * sn * c * ixy + sn * sn * iyy
        values.append(float(np.percentile(np.abs(d), 99.5)) / spread * 100.0)
    return round(min(values), 1), round(max(values), 1)


def _paper_map(small):
    """How much each pixel looks like paper: light and colourless (a wooden desk is light but coloured)."""
    cv2, np, pytesseract = _load_cv()
    lab = cv2.cvtColor(small, cv2.COLOR_BGR2LAB).astype(np.float32)
    chroma = np.hypot(lab[..., 1] - 128, lab[..., 2] - 128)
    return lab[..., 0] - 1.5 * chroma


def _snap_to_paper(image, corners):
    """The AI's corners (photo pixels, TL TR BR BL), each side snapped onto the paper's real edge: along the side, the
    strongest step from paper (inside) to not-paper (outside) within 4.5 % of the photo's diagonal, a robust line
    through those points, and the corners where neighbouring lines meet. A side with no clear edge (the page runs off
    the photo, a white desk) keeps the AI's line; a corner that would move further than the search band keeps the
    AI's point. So the crop is exact even when the model's points are a little off."""
    cv2, np, pytesseract = _load_cv()
    height, width = image.shape[:2]
    k = 900.0 / max(height, width)
    small = cv2.resize(image, (max(1, int(width * k)), max(1, int(height * k))), interpolation=cv2.INTER_AREA) if k < 1 else image
    k = min(k, 1.0)
    sh, sw = small.shape[:2]
    paper = cv2.GaussianBlur(_paper_map(small), (0, 0), 1.6)

    def sample(xs, ys):
        xs = np.clip(xs, 0, sw - 1.001)
        ys = np.clip(ys, 0, sh - 1.001)
        x0 = np.floor(xs).astype(int)
        y0 = np.floor(ys).astype(int)
        fx = xs - x0
        fy = ys - y0
        return (paper[y0, x0] * (1 - fx) * (1 - fy) + paper[y0, x0 + 1] * fx * (1 - fy) + paper[y0 + 1, x0] * (1 - fx) * fy + paper[y0 + 1, x0 + 1] * fx * fy)

    pts = np.array(corners, dtype=np.float64).reshape(4, 2) * k
    centre = pts.mean(axis=0)
    band = 0.045 * float(np.hypot(sw, sh))
    lines = []
    for i in range(4):
        a, b = pts[i], pts[(i + 1) % 4]
        d = b - a
        length = float(np.hypot(*d)) or 1.0
        t = d / length
        n = np.array([-t[1], t[0]])
        if np.dot((a + b) / 2 - centre, n) < 0:
            n = -n
        on_border = all(min(p[0], p[1], sw - 1 - p[0], sh - 1 - p[1]) < 3 for p in (a, b))
        found = []
        if not on_border:
            offs = np.arange(-band, band, 1.0)
            for frac in np.linspace(0.12, 0.88, 40):
                base = a + d * frac
                xs = base[0] + n[0] * offs
                ys = base[1] + n[1] * offs
                step = sample(xs - n[0] * 3, ys - n[1] * 3) - sample(xs + n[0] * 3, ys + n[1] * 3)
                j = int(np.argmax(step))
                if step[j] > 12:
                    found.append(base + n * offs[j])
        if len(found) >= 14:
            vx, vy, x0, y0 = cv2.fitLine(np.array(found, dtype=np.float32), cv2.DIST_HUBER, 0, 0.01, 0.01).ravel()
            lines.append((np.array([x0, y0]), np.array([vx, vy])))
        else:
            lines.append((a, t))
    out = []
    for i in range(4):
        p1, v1 = lines[(i - 1) % 4]
        p2, v2 = lines[i]
        m = np.array([v1, -v2]).T
        if abs(np.linalg.det(m)) < 1e-6:
            out.append(pts[i])
            continue
        sol = np.linalg.solve(m, p2 - p1)
        c = p1 + v1 * sol[0]
        out.append(c if np.hypot(*(c - pts[i])) <= band * 1.6 else pts[i])
    out = np.clip(np.array(out), 0, [sw - 1, sh - 1]) / k
    return out.astype("float32")


def _paper_region(image):
    """The page as the largest light, colourless region (a fallback when the AI gave no corners): page found on 4 of 6
    realistic photos where the edge-only finder found none (it needs a crisp outline against a contrasting desk)."""
    cv2, np, pytesseract = _load_cv()
    height, width = image.shape[:2]
    k = 800.0 / max(height, width)
    small = cv2.resize(image, (max(1, int(width * k)), max(1, int(height * k))), interpolation=cv2.INTER_AREA)
    paper = cv2.GaussianBlur(_paper_map(small), (0, 0), 3)
    p8 = cv2.normalize(paper, None, 0, 255, cv2.NORM_MINMAX).astype(np.uint8)
    _, mask = cv2.threshold(p8, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    ks = max(5, int(0.03 * max(small.shape[:2])))
    mask = cv2.morphologyEx(mask, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (ks, ks)))
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (ks // 2 | 1, ks // 2 | 1)))
    count, labels, stats, _ = cv2.connectedComponentsWithStats(mask)
    if count <= 1:
        return None
    i = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    share = stats[i, cv2.CC_STAT_AREA] / float(small.shape[0] * small.shape[1])
    if share < 0.15 or share > 0.985:
        return None
    contours, _ = cv2.findContours((labels == i).astype(np.uint8) * 255, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    hull = cv2.convexHull(max(contours, key=cv2.contourArea))
    peri = cv2.arcLength(hull, True)
    quad = None
    for eps in np.linspace(0.01, 0.08, 15):
        approx = cv2.approxPolyDP(hull, eps * peri, True)
        if len(approx) == 4:
            quad = approx.reshape(4, 2).astype("float32")
            break
        if len(approx) < 4:
            break
    if quad is None:
        p = hull.reshape(-1, 2).astype("float32")
        sm = p.sum(1)
        df = p[:, 0] - p[:, 1]
        quad = np.array([p[np.argmin(sm)], p[np.argmax(df)], p[np.argmax(sm)], p[np.argmin(df)]], dtype="float32")
    return quad / k


def _strong_sharpen(image, blur_px: float):
    """Unsharp mask on lightness, as wide and as strong as the measured blur (soft threshold: paper grain untouched)."""
    cv2, np, pytesseract = _load_cv()
    lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
    l_channel, a_channel, b_channel = cv2.split(lab)
    lf = l_channel.astype(np.float32) / 255.0
    radius = max(1.0, blur_px * 1.3)
    amount = 0.8 + min(2.6, blur_px * 1.6)
    detail = lf - cv2.GaussianBlur(lf, (0, 0), radius)
    detail = np.sign(detail) * np.maximum(0.0, np.abs(detail) - 0.01)
    out = np.clip((lf + amount * detail) * 255.0, 0, 255).astype(np.uint8)
    return cv2.cvtColor(cv2.merge((out, a_channel, b_channel)), cv2.COLOR_LAB2BGR)


def _scan_clean(page):
    """The scanner look for a cropped page: its lighting flattened (each pixel divided by the paper's own brightness
    there: a median over ~1/8 of the page, so neither ink nor the bright rims a phone's JPEG leaves round letters
    count), paper made white and ink dark, colours kept (diagrams stay coloured). A max-based background left dark
    smudges round dense print (2026-12-03); the median does not. Glare and shadows go with the lighting."""
    cv2, np, pytesseract = _load_cv()
    gray8 = cv2.cvtColor(page, cv2.COLOR_BGR2GRAY)
    h, w = gray8.shape
    small = cv2.resize(gray8, (max(8, w // 4), max(8, h // 4)), interpolation=cv2.INTER_AREA)
    k = max(15, int(max(small.shape) / 8))
    k = min(k | 1, 255)
    med = cv2.medianBlur(cv2.medianBlur(small, k), 5)
    bg = cv2.GaussianBlur(cv2.resize(med, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32), (0, 0), max(4.0, max(h, w) / 120.0))
    gray = gray8.astype(np.float32)
    norm = np.clip(gray / np.maximum(bg, 1.0) * 255.0, 0, 300)
    lo = float(np.percentile(norm, 1.0))
    hi = max(float(np.percentile(norm, 55)), lo + 40.0)
    stretched = np.clip((norm - lo) / (hi - lo) * 255.0, 0, 255)
    gain = (stretched + 1.0) / (gray + 1.0)
    out = np.clip(page.astype(np.float32) * gain[..., None], 0, 255)
    # White balance on the paper: a lamp's warm cast left "white" pages beige. Each channel is scaled so the paper
    # (the brightest 40 %) is neutral; ink and diagram colours move with it.
    lum = out.mean(axis=2)
    paper = lum >= np.percentile(lum, 60)
    if paper.sum() > 100:
        means = out[paper].mean(axis=0)
        target = float(means.max())
        scale = np.clip(target / np.maximum(means, 1.0), 1.0, 1.35)
        out = np.clip(out * scale[None, None, :], 0, 255)
    # Paper is white, not speckled: whitening multiplies the camera's colour noise too (pink and green flecks showed
    # in a lesson's zoomed crop, 2026-12-03). Light, nearly colourless pixels lose their tint; ink keeps its colour
    # and so do diagrams (their colours are far stronger than the noise).
    lab = cv2.cvtColor(out.astype(np.uint8), cv2.COLOR_BGR2LAB).astype(np.float32)
    a_off = lab[..., 1] - 128.0
    b_off = lab[..., 2] - 128.0
    chroma = np.hypot(a_off, b_off)
    light = np.clip((lab[..., 0] - 150.0) / 60.0, 0.0, 1.0)
    faint = np.clip((22.0 - chroma) / 12.0, 0.0, 1.0)
    keep = 1.0 - light * faint
    lab[..., 1] = 128.0 + a_off * keep
    lab[..., 2] = 128.0 + b_off * keep
    # And clean white: near-white paper mottle (lightness 200-238) lifted smoothly to white; ink, pencil and
    # diagrams sit well below the knee and are untouched.
    lightness = lab[..., 0]
    knee = np.clip((lightness - 200.0) / 38.0, 0.0, 1.0)
    lab[..., 0] = lightness + (255.0 - lightness) * knee * knee
    out = cv2.cvtColor(np.clip(lab, 0, 255).astype(np.uint8), cv2.COLOR_LAB2BGR)
    return out.astype(np.uint8)


def _corners_from_text(text: str | None, width: int, height: int):
    """8 fractions (x, y of TL TR BR BL) as photo pixels, or None."""
    return _given_corners(text, width, height)


def photo_page(input_path: Path, output_dir: Path, corners_text: str | None = None, ai_corners_text: str | None = None) -> None:
    """A photographed page, ready to be read and shown like a scanned one (lib/capture/photo.ts). The crop: the
    student's own (`--corners`, used as given), else the AI's (`--ai-corners`, snapped onto the paper's edge), else the
    largest paper-like region, else the old edge finder. Then flattened, its blur measured on the page itself
    (`focus`, and `dirMin`/`dirMax` for hand shake), sharpened to match and, when a page was cropped, cleaned like a
    scanner (white paper, dark ink, no glare). Three copies — page.jpg (<=2400 px, read and cropped), vision.jpg
    (<=1600 px, the page image lessons show) and thumb.jpg (<=420 px) — and its metrics as JSON, with the crop used as
    fractions of the photo (`corners`, TL TR BR BL; null when no page was found and none was given)."""
    cv2, np, pytesseract = _load_cv()
    image = cv2.imread(str(input_path), cv2.IMREAD_COLOR)
    if image is None:
        raise RuntimeError(f"Could not read photo: {input_path}")
    height, width = image.shape[:2]
    scale = 1000.0 / max(height, width)
    probe = cv2.resize(image, (max(1, int(width * scale)), max(1, int(height * scale)))) if scale < 1 else image
    gray = cv2.cvtColor(probe, cv2.COLOR_BGR2GRAY)
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    brightness = float(gray.mean())
    given = _corners_from_text(corners_text, width, height)
    method = None
    corners = None
    if given is not None:
        corners, method = given, "student"
    else:
        ai = _corners_from_text(ai_corners_text, width, height)
        if ai is not None:
            corners, method = _snap_to_paper(image, _order_corners(ai)), "ai"
        else:
            region = _paper_region(image)
            if region is not None:
                corners, method = region, "region"
            else:
                edges = _page_outline(image)
                if edges is not None:
                    corners, method = edges, "edges"
    warped = False
    used = None
    if corners is not None:
        tl, tr, br, bl = _order_corners(corners)
        used = [tl, tr, br, bl]
        out_w = int(max(np.linalg.norm(br - bl), np.linalg.norm(tr - tl)))
        out_h = int(max(np.linalg.norm(tr - br), np.linalg.norm(tl - bl)))
        whole = all(abs(a - b) < 2 for p, q in zip(used, [(0, 0), (width - 1, 0), (width - 1, height - 1), (0, height - 1)]) for a, b in zip(p, q))
        minimum = 100 if method == "student" else 200
        if not whole and out_w > minimum and out_h > minimum:
            matrix = cv2.getPerspectiveTransform(np.array([tl, tr, br, bl], dtype="float32"), np.array([[0, 0], [out_w - 1, 0], [out_w - 1, out_h - 1], [0, out_h - 1]], dtype="float32"))
            image = cv2.warpPerspective(image, matrix, (out_w, out_h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
            warped = True
    focus = _focus_score(image)
    dir_min, dir_max = _directional_focus(image)
    longest = max(image.shape[:2])
    blur_px = round(float(np.sqrt(max(0.0, (30.0 / max(focus, 1.0)) ** 2 - 0.34 ** 2))) * longest / 1000.0, 2)
    if corners is not None:
        # A page: sharpened as much as its blur needs, then cleaned like a scanner.
        image = _scan_clean(_strong_sharpen(image, blur_px))
    else:
        # No page found (the student may still crop it): sharpened and a little contrast, nothing whitened.
        image, blur_px = _sharpen(image, focus)
        lab = cv2.cvtColor(image, cv2.COLOR_BGR2LAB)
        l_channel, a_channel, b_channel = cv2.split(lab)
        l_channel = cv2.createCLAHE(clipLimit=1.6, tileGridSize=(8, 8)).apply(l_channel)
        image = cv2.cvtColor(cv2.merge((l_channel, a_channel, b_channel)), cv2.COLOR_LAB2BGR)

    def fit(img, longest_side):
        h, w = img.shape[:2]
        k = min(1.0, longest_side / max(h, w))
        return cv2.resize(img, (max(1, int(w * k)), max(1, int(h * k))), interpolation=cv2.INTER_AREA) if k < 1 else img

    page = fit(image, 2400)
    cv2.imwrite(str(output_dir / "page.jpg"), page, [cv2.IMWRITE_JPEG_QUALITY, 90])
    cv2.imwrite(str(output_dir / "vision.jpg"), fit(page, 1600), [cv2.IMWRITE_JPEG_QUALITY, 85])
    cv2.imwrite(str(output_dir / "thumb.jpg"), fit(page, 420), [cv2.IMWRITE_JPEG_QUALITY, 78])
    print(json.dumps({
        "width": int(page.shape[1]),
        "height": int(page.shape[0]),
        "sharpness": round(sharpness, 1),
        "brightness": round(brightness, 1),
        "focus": focus,
        "dirMin": dir_min,
        "dirMax": dir_max,
        "blurPx": blur_px,
        "pageFound": corners is not None,
        "cropGiven": method == "student",
        "method": method,
        "warped": warped,
        "corners": [round(float(v), 4) for pt in used for v in (pt[0] / max(1, width - 1), pt[1] / max(1, height - 1))] if used is not None else None,
    }))


def main() -> None:
    parser = argparse.ArgumentParser()
    subparsers = parser.add_subparsers(dest="command", required=True)
    render = subparsers.add_parser("render")
    render.add_argument("--input", required=True, type=Path)
    render.add_argument("--output-dir", required=True, type=Path)
    render.add_argument("--dpi", type=int, default=400)
    # 0 means "do not produce one". Thumbnail callers want nothing extra; the lesson pipeline
    # passes a real value and gets a page image sized for a vision model.
    render.add_argument("--vision-dpi", type=int, default=0)
    # Comma-separated 1-based pages to rasterise; absent means every page.
    render.add_argument("--pages", type=str, default="")
    # Streams page previews as NDJSON on stdout. No --output-dir: nothing is written to disk.
    thumbs = subparsers.add_parser("thumbs")
    thumbs.add_argument("--input", required=True, type=Path)
    thumbs.add_argument("--dpi", type=int, default=150)
    crop = subparsers.add_parser("crop")
    # Optional: a batched manifest names its own page images, so only the single-page form needs it.
    crop.add_argument("--page", type=Path, default=None)
    crop.add_argument("--regions", required=True, type=Path)
    crop.add_argument("--output-dir", required=True, type=Path)
    # A photographed page (the phone capture): flattened and written as page/vision/thumb JPEGs.
    photo = subparsers.add_parser("photo")
    photo.add_argument("--input", required=True, type=Path)
    photo.add_argument("--output-dir", required=True, type=Path)
    # The student's own crop: "x1,y1,...,x4,y4" as fractions of the photo (the crop editor's corners).
    photo.add_argument("--corners", type=str, default="")
    # The AI's crop (lib/capture/pageCorners.ts): the same 8 fractions, snapped onto the paper's edge before use.
    photo.add_argument("--ai-corners", type=str, default="")
    args = parser.parse_args()
    if getattr(args, "output_dir", None) is not None:
        args.output_dir.mkdir(parents=True, exist_ok=True)

    if args.command == "thumbs":
        stream_thumbnails(args.input, int(clamp(args.dpi, 24, 600)))
        return

    if args.command == "photo":
        photo_page(args.input, args.output_dir, args.corners or None, args.ai_corners or None)
        return

    if args.command == "render":
        # The floor is 24, not 300. The high floor existed to protect figure-cropping quality —
        # cropping a diagram out of a low-resolution page produces a blurry asset — but the same
        # renderer now also serves page THUMBNAILS, which want the opposite: ~40 DPI, a few KB, and
        # a tenth of the work. Silently clamping 40 up to 300 made every thumbnail a 1.2 MB
        # full-resolution page.
        #
        # Callers that need crop quality pass the pipeline default (400) and are unaffected.
        vision_dpi = int(clamp(args.vision_dpi, 0, 200)) if args.vision_dpi > 0 else 0
        only_pages = {int(value) for value in args.pages.split(",") if value.strip().isdigit()} or None
        render_pdf(args.input, args.output_dir, int(clamp(args.dpi, 24, 600)), vision_dpi, only_pages)
    else:
        crop_regions(args.page, args.regions, args.output_dir)


if __name__ == "__main__":
    main()

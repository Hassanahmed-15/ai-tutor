// THE PDF READER (read.html; owner, 2026-12-05). A PDF opens here at once, from the computer (it is
// never uploaded just to read it). Scroll it; mark anything with the pencil, box or highlighter, or
// click a word; Enter and Aria explains it on the same board as the desktop app's ⌃⌥A screen marks
// (board.js): she draws it on the pencil board when a drawing helps, or only says it (she decides,
// lib/screen/explain.ts "SHOW:"). She gets the PDF's own words under the mark, so she never misreads
// them. "Make a lesson" (L) or "Practice" (P) hands the file and what was marked to the front page,
// which opens the planning chat with them (components/pages/LandingPage.tsx, lib/readerShelf.ts).
import { Board } from "./board.js";
import { MIN_MARK_PX, boxPoints, dragRect, drawDragBox, drawMarkOn, marksBounds, pathLength, regionAt, shotFrom, showVideo, snipBox } from "./mark.js";
import { createListener } from "./listen.js";
import { HANDOFF_KEY, getFile, idOf, listFiles, saveFile, setPlace } from "./reader-store.js";

const params = new URLSearchParams(location.search);
const MOCK = params.has("mock");
const $ = (sel) => document.querySelector(sel);
const BAR = 56; // the bar's height: the pages start under it
const DPR = Math.max(2, window.devicePixelRatio || 1); // pages are drawn sharp enough to crop
const ZOOMS = [0.5, 0.67, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3];
// The desktop app hides Chrome's speech recogniser (desktop-app/preload.js): the name is there, empty.
const IN_APP = /Chrome\//.test(navigator.userAgent) && "webkitSpeechRecognition" in window && window.webkitSpeechRecognition === undefined;
const MAC = /Macintosh|Mac OS X/.test(navigator.userAgent);

const pagesEl = $("#pages");
const inkCanvas = $("#ink");
const ink = inkCanvas.getContext("2d");
const pop = $(".r-pop");

let pdfjs = null;
let doc = null; // { id, name, pdf, pages: [{ n, page, w, h, box, canvas, drawnAt, text }] }
let zoom = 1;
let fit = 1; // CSS pixels per PDF point at 100%
let tool = "pencil";
let marks = []; // in page-content coordinates (scroll included), so they move with the PDF
let mark = null;
let drawing = false;
let explained = false; // the marks on the page were explained: the next mark starts afresh
let slid = 0; // how far the pages slid left to make room for the board

try {
  const saved = localStorage.getItem("aria-screen-tool");
  if (["pencil", "box", "highlight"].includes(saved)) tool = saved;
} catch {
  // Private storage: the pencil.
}
if (MAC) for (const k of document.querySelectorAll(".r-mod")) k.textContent = "⌘";

// ── the board ──────────────────────────────────────────────────────────────────────────────────

const big = $("#big");
const bigVideo = $("#big video");
const board = new Board($("#board"), {
  mock: MOCK,
  // ?quiet: no voice (tests); she still moves through her sentences at a speaking pace.
  voiceOn: () => !params.has("quiet"),
  decide: true, // she chooses a drawing or words only
  top: BAR + 70, // under the bar and her capsule
  dock: true, // at the right edge; the page slides left so the board never covers what was marked
  onClose: () => {
    listener.stop();
    clearMarks();
    slidePages(0);
  },
  onBigger: (url, vtt) => {
    if (!url) return;
    showVideo(bigVideo, url, vtt);
    big.hidden = false;
  },
  onMic: () => {
    const on = !listener.on;
    try {
      localStorage.setItem("aria-screen-mic", on ? "on" : "off");
    } catch {
      // Private storage: the choice lasts until the page closes.
    }
    if (on) listener.start();
    else listener.stop();
  },
  onShown: (kind) => (window.__readerShown = kind),
});
big.addEventListener("click", (e) => {
  if (e.target !== big) return;
  big.hidden = true;
  bigVideo.pause();
});

const listener = createListener({
  speaking: () => board.voice.speaking,
  onState: (state) => board.setMic(state),
  onQuestion: (text) => board.ask(text) && (board.p.ask.q.value = ""),
  onStop: ({ quiet } = {}) => {
    board.hush();
    if (quiet) board.setMic("waiting");
  },
});

/** "Aria, …" by voice: on by default in the desktop app; a browser asks for the microphone first. */
function micWanted() {
  if (MOCK && !params.has("listen")) return false;
  try {
    const v = localStorage.getItem("aria-screen-mic");
    return v ? v === "on" : IN_APP;
  } catch {
    return IN_APP;
  }
}

// ── opening a PDF ──────────────────────────────────────────────────────────────────────────────

async function library() {
  if (!pdfjs) {
    pdfjs = await import("/pdfjs/pdf.min.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  }
  return pdfjs;
}

function toast(text, ms = 3200) {
  const t = $(".r-toast");
  t.textContent = text;
  t.hidden = false;
  clearTimeout(t.timer);
  t.timer = setTimeout(() => (t.hidden = true), ms);
}

/** Opens a PDF (a File, or a saved shelf entry) and shows its first page as soon as it is drawn. */
async function openPdf(file, { id = idOf(file), page: startPage } = {}) {
  if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) return toast("That isn't a PDF. Choose a PDF file.");
  $(".r-loading").hidden = false;
  try {
    const lib = await library();
    // pdf.js takes the bytes over (they are moved to its worker): it gets its own copy.
    const bytes = new Uint8Array(await file.arrayBuffer());
    const pdf = await lib.getDocument({ data: bytes, cMapUrl: "/pdfjs/cmaps/", cMapPacked: true, standardFontDataUrl: "/pdfjs/standard_fonts/" }).promise;
    closePdf();
    doc = { id, name: file.name.replace(/\.pdf$/i, ""), pdf, pages: [] };
    $(".r-empty").hidden = true;
    $(".r-file").hidden = $(".r-tools").hidden = $(".r-zoom").hidden = $(".r-lesson-all").hidden = $(".r-ask").hidden = false;
    pagesEl.hidden = false;
    $(".r-name").textContent = doc.name;
    $(".r-name").title = file.name;
    $(".r-count").textContent = String(pdf.numPages);
    document.title = `${doc.name} · Aria`;
    // Every page gets its place first (the first page's size until its own is known), so the
    // scrollbar is right and a far page can be jumped to at once.
    const first = await pdf.getPage(1);
    const v1 = first.getViewport({ scale: 1 });
    fit = fitScale(v1.width);
    for (let n = 1; n <= pdf.numPages; n++) {
      const box = document.createElement("div");
      box.className = "r-page-box";
      box.dataset.n = String(n);
      pagesEl.append(box);
      doc.pages.push({ n, page: n === 1 ? first : null, w: v1.width, h: v1.height, box, canvas: null, drawnAt: 0, text: null });
    }
    layout();
    $(".r-loading").hidden = true;
    pagesEl.focus({ preventScroll: true });
    const back = Math.min(pdf.numPages, Math.max(1, Number(startPage) || 1));
    if (back > 1) goToPage(back, false);
    watchPages();
    history.replaceState(null, "", `?id=${encodeURIComponent(id)}${MOCK ? "&mock=1" : ""}`);
    firstHelp();
    // The rest of the pages' sizes, in the background.
    measureAll(doc);
    // Kept on the shelf (this browser only) to open again, and for "Make a lesson".
    saveFile({ id, name: file.name, size: file.size, blob: file instanceof Blob ? file : new Blob([bytes]) }).catch(() => (doc && (doc.unsaved = true)));
  } catch (err) {
    $(".r-loading").hidden = true;
    toast(/password/i.test(err?.message ?? "") ? "That PDF has a password. Open it without one." : `Couldn't open that PDF: ${err?.message ?? err}`, 6000);
    if (!doc) showEmpty();
  }
}

function closePdf() {
  observer?.disconnect();
  clearMarks();
  board.close();
  pagesEl.replaceChildren();
  // pdf.js 6 lets a document go through the task that loaded it.
  try {
    doc?.pdf.loadingTask?.destroy();
  } catch {
    // Already gone.
  }
  doc = null;
}

async function measureAll(d) {
  for (const p of d.pages) {
    if (doc !== d) return;
    if (!p.page) p.page = await d.pdf.getPage(p.n);
    const v = p.page.getViewport({ scale: 1 });
    if (v.width !== p.w || v.height !== p.h) {
      [p.w, p.h] = [v.width, v.height];
      sizePage(p);
    }
  }
}

function fitScale(pageWidth) {
  const w = pagesEl.clientWidth || innerWidth;
  // A phone gives the page nearly all its width; a computer keeps margins and the page numbers.
  const room = Math.min(w, 1600) - (w < 700 ? 20 : 108);
  return Math.max(0.3, Math.min(room, 980) / pageWidth);
}

function sizePage(p) {
  const s = fit * zoom;
  p.box.style.width = `${Math.round(p.w * s)}px`;
  p.box.style.height = `${Math.round(p.h * s)}px`;
}

function layout() {
  if (!doc) return;
  for (const p of doc.pages) sizePage(p);
  $(".r-zoomv").textContent = `${Math.round(zoom * 100)}%`;
  redrawSoon();
}

// ── drawing the pages (only those near the screen; far ones are let go) ───────────────────────

let observer = null;
const queue = new Set();
let drawingPages = false;

function watchPages() {
  observer?.disconnect();
  observer = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) queue.add(doc.pages[Number(e.target.dataset.n) - 1]);
    drainQueue();
  }, { root: pagesEl, rootMargin: "1400px 0px" });
  for (const p of doc.pages) observer.observe(p.box);
}

async function drainQueue() {
  if (drawingPages) return;
  drawingPages = true;
  try {
    while (queue.size && doc) {
      // The page nearest the middle of the screen first.
      const mid = pagesEl.scrollTop + pagesEl.clientHeight / 2;
      const next = [...queue].sort((a, b) => Math.abs(a.box.offsetTop - mid) - Math.abs(b.box.offsetTop - mid))[0];
      queue.delete(next);
      await drawPage(next);
    }
  } finally {
    drawingPages = false;
  }
}

async function drawPage(p) {
  const d = doc;
  const s = fit * zoom;
  if (!d || p.drawnAt === s) return;
  if (!p.page) p.page = await d.pdf.getPage(p.n);
  const viewport = p.page.getViewport({ scale: s * DPR });
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const ctx = canvas.getContext("2d");
  try {
    await p.page.render({ canvasContext: ctx, canvas, viewport }).promise;
  } catch (err) {
    console.warn(`[reader] page ${p.n}: ${err?.message ?? err}`);
    return;
  }
  if (doc !== d) return;
  p.canvas?.remove();
  p.canvas = canvas;
  p.drawnAt = fit * zoom === s ? s : 0;
  p.box.append(canvas);
}

/** Pages far from the screen give their pictures back (a 300-page book would fill the memory). */
function letGoFar() {
  if (!doc) return;
  const top = pagesEl.scrollTop - 5000;
  const bottom = pagesEl.scrollTop + pagesEl.clientHeight + 5000;
  for (const p of doc.pages) {
    if (!p.canvas) continue;
    const y = p.box.offsetTop;
    if (y + p.box.offsetHeight < top || y > bottom) {
      p.canvas.width = p.canvas.height = 0;
      p.canvas.remove();
      p.canvas = null;
      p.drawnAt = 0;
    }
  }
}

let redrawTimer = null;
function redrawSoon() {
  clearTimeout(redrawTimer);
  redrawTimer = setTimeout(() => {
    if (!doc) return;
    // Pages on or near the screen are drawn again at the new size.
    const top = pagesEl.scrollTop - 1400;
    const bottom = pagesEl.scrollTop + pagesEl.clientHeight + 1400;
    for (const p of doc.pages) if (p.box.offsetTop + p.box.offsetHeight > top && p.box.offsetTop < bottom) queue.add(p);
    drainQueue();
  }, 120);
}

// ── where the student is ───────────────────────────────────────────────────────────────────────

function pageInView() {
  if (!doc) return 1;
  const mid = pagesEl.scrollTop + pagesEl.clientHeight * 0.35;
  let at = doc.pages[0];
  for (const p of doc.pages) {
    if (p.box.offsetTop <= mid) at = p;
    else break;
  }
  return at.n;
}

function goToPage(n, smooth = true) {
  const p = doc?.pages[n - 1];
  if (!p) return;
  pagesEl.scrollTo({ top: p.box.offsetTop - 16, behavior: smooth ? "smooth" : "instant" });
}

let placeTimer = null;
pagesEl.addEventListener("scroll", () => {
  const n = pageInView();
  const input = $(".r-pageno");
  if (document.activeElement !== input) input.value = String(n);
  drawInk();
  placePop();
  clearTimeout(placeTimer);
  placeTimer = setTimeout(() => {
    letGoFar();
    if (doc) setPlace(doc.id, n).catch(() => {});
  }, 400);
}, { passive: true });

$(".r-pageno").addEventListener("change", (e) => {
  const n = Math.round(Number(e.target.value));
  if (doc && n >= 1 && n <= doc.pages.length) goToPage(n);
  else e.target.value = String(pageInView());
  pagesEl.focus({ preventScroll: true });
});

function setZoom(next) {
  if (!doc) return;
  const keep = pagesEl.scrollTop / Math.max(1, pagesEl.scrollHeight);
  zoom = Math.min(3, Math.max(0.5, next));
  clearMarks();
  layout();
  pagesEl.scrollTop = keep * pagesEl.scrollHeight;
}
function zoomStep(dir) {
  const i = ZOOMS.findIndex((z) => z >= zoom - 0.001);
  setZoom(ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, (i < 0 ? ZOOMS.length - 1 : i) + dir))]);
}
$(".r-zoom").addEventListener("click", (e) => {
  const dir = Number(e.target.closest("[data-zoom]")?.dataset.zoom);
  if (dir) zoomStep(dir);
});
addEventListener("resize", () => {
  sizeInk();
  if (!doc) return;
  fit = fitScale(doc.pages[0].w);
  layout();
});

// ── marking ────────────────────────────────────────────────────────────────────────────────────

const TOOLS = ["pencil", "box", "highlight"];
function pickTool(next) {
  if (!TOOLS.includes(next)) return;
  tool = next;
  try {
    localStorage.setItem("aria-screen-tool", next);
  } catch {
    // Private storage.
  }
  for (const b of document.querySelectorAll(".r-tools .tool")) b.setAttribute("aria-pressed", String(b.dataset.tool === tool));
  document.body.classList.toggle("tool-highlight", tool === "highlight");
}
pickTool(tool);
$(".r-tools").addEventListener("click", (e) => pickTool(e.target.closest("[data-tool]")?.dataset.tool));

function sizeInk() {
  inkCanvas.width = Math.round(innerWidth * DPR);
  inkCanvas.height = Math.round((innerHeight - BAR) * DPR);
  ink.setTransform(DPR, 0, 0, DPR, 0, 0);
  drawInk();
}

/** Content point (scroll included) → a point on the screen under the bar ("local"). */
const offset = () => [pagesEl.scrollLeft, pagesEl.scrollTop];
function moved(m, dx, dy) {
  if (m.exact) m = { ...m, exact: { left: m.exact.left + dx, right: m.exact.right + dx, top: m.exact.top + dy, bottom: m.exact.bottom + dy } };
  if (m.rect) return { ...m, rect: { left: m.rect.left + dx, right: m.rect.right + dx, top: m.rect.top + dy, bottom: m.rect.bottom + dy } };
  return { ...m, points: m.points.map(([x, y]) => [x + dx, y + dy]) };
}
const local = (m) => {
  const [sx, sy] = offset();
  return moved(m, -sx, -sy);
};

function drawInk() {
  ink.clearRect(0, 0, innerWidth, innerHeight);
  for (const m of marks) drawMarkOn(ink, local(m), { penW: 4 });
  if (mark?.tool === "box") drawDragBox(ink, dragRect(local(mark).points));
  else if (mark) drawMarkOn(ink, local(mark), { penW: 4 });
}

function clearMarks() {
  marks = [];
  explained = false;
  mark = null;
  drawing = false;
  pop.hidden = true;
  drawInk();
}

/** The buttons beside the marks: under them, or over them when there is no room below. */
function placePop() {
  if (!marks.length || drawing || explained) return void (pop.hidden = true);
  const b = marksBounds(marks.map(local));
  const w = pop.offsetWidth || 360;
  const h = pop.offsetHeight || 42;
  const H = innerHeight - BAR;
  let top = b.bottom + 12;
  if (top + h > H - 80) top = b.top - h - 12;
  // Off screen (scrolled away): the buttons wait at the bottom.
  if (b.bottom < 0 || b.top > H) top = H - h - 84;
  pop.style.top = `${BAR + Math.max(8, Math.min(H - h - 8, top))}px`;
  pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, (b.left + b.right) / 2 - slid - w / 2))}px`;
  pop.hidden = false;
}

function pointLocal(e) {
  const r = pagesEl.getBoundingClientRect();
  return [e.clientX - r.left, e.clientY - r.top];
}

pagesEl.addEventListener("pointerdown", (e) => {
  // A finger is handled by the touch events below: it scrolls unless it holds still first.
  if (e.pointerType === "touch" || e.button !== 0 || !doc) return;
  // The scrollbar scrolls; it does not mark.
  if (e.offsetX >= pagesEl.clientWidth || e.target === pagesEl && e.offsetY >= pagesEl.clientHeight) return;
  e.preventDefault();
  pagesEl.focus({ preventScroll: true });
  pagesEl.setPointerCapture(e.pointerId);
  const [sx, sy] = offset();
  const [x, y] = pointLocal(e);
  if (explained) clearMarks();
  drawing = true;
  pop.hidden = true;
  mark = { tool, points: [[x + sx, y + sy]] };
  drawInk();
});

pagesEl.addEventListener("pointermove", (e) => {
  if (!drawing || e.pointerType === "touch") return;
  const [sx, sy] = offset();
  for (const ev of e.getCoalescedEvents?.() ?? [e]) {
    const [x, y] = pointLocal(ev);
    mark.points.push([x + sx, y + sy]);
  }
  drawInk();
});

pagesEl.addEventListener("pointerup", (e) => {
  if (!drawing || e.pointerType === "touch") return;
  drawing = false;
  endMark();
});
pagesEl.addEventListener("pointercancel", (e) => {
  if (e.pointerType === "touch") return;
  drawing = false;
  mark = null;
  drawInk();
});

/**
 * ON A PHONE OR TABLET: one finger scrolls as usual; a tap marks the word, line or picture under it;
 * pressing and holding (a short buzz) and then drawing makes a mark with the chosen tool.
 */
const HOLD_MS = 380;
let touch = null; // { x, y, t, moved, held, timer }
function touchPoint(t) {
  const r = pagesEl.getBoundingClientRect();
  return [t.clientX - r.left + pagesEl.scrollLeft, t.clientY - r.top + pagesEl.scrollTop];
}
pagesEl.addEventListener("touchstart", (e) => {
  if (!doc || e.touches.length !== 1) {
    if (touch) clearTimeout(touch.timer);
    touch = null;
    return;
  }
  const t = e.touches[0];
  const at = touchPoint(t);
  touch = { x: t.clientX, y: t.clientY, at, t: performance.now(), moved: false, held: false, timer: 0 };
  touch.timer = setTimeout(() => {
    if (!touch || touch.moved) return;
    touch.held = true;
    if (explained) clearMarks();
    drawing = true;
    pop.hidden = true;
    mark = { tool, points: [touch.at] };
    navigator.vibrate?.(15);
    drawInk();
  }, HOLD_MS);
}, { passive: true });
pagesEl.addEventListener("touchmove", (e) => {
  if (!touch) return;
  const t = e.touches[0];
  if (touch.held) {
    // Drawing: the page holds still.
    e.preventDefault();
    mark.points.push(touchPoint(t));
    drawInk();
  } else if (Math.hypot(t.clientX - touch.x, t.clientY - touch.y) > 10) {
    touch.moved = true;
    clearTimeout(touch.timer);
  }
}, { passive: false });
pagesEl.addEventListener("touchend", () => {
  if (!touch) return;
  clearTimeout(touch.timer);
  const { held, moved, at } = touch;
  touch = null;
  if (held) {
    drawing = false;
    endMark();
  } else if (!moved) {
    // A tap: what is under the finger.
    if (explained) clearMarks();
    mark = { tool, points: [at] };
    endMark();
  }
});
pagesEl.addEventListener("touchcancel", () => {
  if (touch) clearTimeout(touch.timer);
  touch = null;
  drawing = false;
  mark = null;
  drawInk();
});

/** The pointer went up: a click (what is under it), a box, a snip or a drawn mark joins the marks. */
function endMark() {
  const m = mark;
  mark = null;
  if (!m) return false;
  const [sx, sy] = offset();
  const rect = m.tool === "box" ? dragRect(m.points) : null;
  if (m.tool === "box" ? !rect : pathLength(m.points) < MIN_MARK_PX) {
    const [cx, cy] = [m.points[0][0] - sx, m.points[0][1] - sy];
    // What is under a click is found at the page's normal reading size: on a phone (or zoomed out)
    // the lines sit so close that they would all run together into one block.
    const under = pagesUnder({ left: cx, right: cx, top: cy, bottom: cy })[0];
    const k = Math.min(4, Math.max(1, 900 / (under?.box.offsetWidth || 900)));
    const big = regionAt(snapshot(), DPR / k, cx * k, cy * k, pagesEl.clientWidth * k, pagesEl.clientHeight * k);
    const found = big && { left: big.left / k, right: big.right / k, top: big.top / k, bottom: big.bottom / k };
    if (!found) {
      drawInk();
      placePop();
      toast("Nothing there: click on a word, formula or picture, or draw round it.", 2400);
      return false;
    }
    const at = { left: found.left + sx, right: found.right + sx, top: found.top + sy, bottom: found.bottom + sy };
    // `exact`: what was found, without the padding the mark is drawn with (its words are read from it).
    if (m.tool === "highlight") marks.push({ tool: "highlight", rect: { left: at.left - 3, right: at.right + 3, top: at.top - 3, bottom: at.bottom + 3 }, exact: at });
    else marks.push({ tool: m.tool, points: boxPoints(at), exact: at });
  } else if (rect) {
    marks.push({ tool: "box", points: boxPoints(rect, 0, 6) });
  } else if (m.tool === "pencil") {
    const snip = snipBox(m.points);
    marks.push({ tool: "pencil", points: snip ? boxPoints(snip, 2) : m.points });
  } else {
    marks.push(m);
  }
  drawInk();
  placePop();
  return true;
}

function undoMark() {
  marks.pop();
  drawInk();
  placePop();
}

/** The PDF as it is on the screen now, drawn from the pages' own pictures (no screen capture). */
function snapshot() {
  const W = pagesEl.clientWidth;
  const H = pagesEl.clientHeight;
  const c = document.createElement("canvas");
  c.width = Math.round(W * DPR);
  c.height = Math.round(H * DPR);
  const g = c.getContext("2d");
  g.fillStyle = "#17161d";
  g.fillRect(0, 0, c.width, c.height);
  const pr = pagesEl.getBoundingClientRect();
  for (const p of doc?.pages ?? []) {
    const r = p.box.getBoundingClientRect();
    if (r.bottom < pr.top || r.top > pr.bottom) continue;
    const [x, y] = [(r.left - pr.left) * DPR, (r.top - pr.top) * DPR];
    g.fillStyle = "#fff";
    g.fillRect(x, y, r.width * DPR, r.height * DPR);
    if (p.canvas) g.drawImage(p.canvas, x, y, r.width * DPR, r.height * DPR);
  }
  return c;
}

/** Pages on the screen not drawn yet (a fast scroll) are drawn before the picture is taken. */
async function drawVisible() {
  const pr = pagesEl.getBoundingClientRect();
  for (const p of doc?.pages ?? []) {
    const r = p.box.getBoundingClientRect();
    if (r.bottom >= pr.top && r.top <= pr.bottom && p.drawnAt !== fit * zoom) await drawPage(p);
  }
}

// ── the PDF's own words ───────────────────────────────────────────────────────────────────────

async function textOf(p) {
  if (!p.page) p.page = await doc.pdf.getPage(p.n);
  p.text ??= await p.page.getTextContent();
  return p.text;
}

/** The pages a box (local pixels) touches. */
function pagesUnder(box) {
  const pr = pagesEl.getBoundingClientRect();
  return (doc?.pages ?? []).filter((p) => {
    const r = p.box.getBoundingClientRect();
    const [l, t] = [r.left - pr.left, r.top - pr.top];
    return !(box.right < l || box.left > l + r.width || box.bottom < t || box.top > t + r.height);
  });
}

/** The PDF's exact words under a box (local pixels), widened to whole words. */
async function wordsUnder(box) {
  const pr = pagesEl.getBoundingClientRect();
  const parts = [];
  for (const p of pagesUnder(box)) {
    const r = p.box.getBoundingClientRect();
    const [left, top] = [r.left - pr.left, r.top - pr.top];
    const text = await textOf(p);
    const k = r.width / p.w; // CSS pixels per PDF point
    const vp = p.page.getViewport({ scale: 1 });
    for (const item of text.items) {
      if (!item.str?.trim()) continue;
      const t = pdfjs.Util.transform(vp.transform, item.transform);
      const h = Math.hypot(t[2], t[3]) * k;
      const x = left + t[4] * k;
      const y = top + t[5] * k - h;
      const w = item.width * k;
      const a = Math.max(x, box.left);
      const b = Math.min(x + w, box.right);
      const vy = Math.min(y + h, box.bottom) - Math.max(y, box.top);
      if (b <= a || w <= 0 || vy < 0.4 * h) continue;
      const s = item.str;
      let i = Math.floor(((a - x) / w) * s.length);
      let j = Math.ceil(((b - x) / w) * s.length);
      while (i > 0 && /\S/.test(s[i - 1])) i--;
      while (j < s.length && /\S/.test(s[j])) j++;
      parts.push(s.slice(i, j), item.hasEOL ? "\n" : " ");
    }
  }
  return parts.join("").replace(/[ \t]+/g, " ").replace(/ *\n */g, "\n").trim().slice(0, 1500);
}

async function pageWords(list) {
  const out = [];
  for (const p of list) {
    const t = await textOf(p);
    out.push(t.items.map((i) => `${i.str}${i.hasEOL ? "\n" : ""}`).join("").replace(/[ \t]+/g, " "));
  }
  return out.join("\n").trim().slice(0, 3000);
}

const pageLabel = (list) => (list.length ? (list.length === 1 ? String(list[0].n) : `${list[0].n}–${list[list.length - 1].n}`) : String(pageInView()));

/** Everything Aria needs about the marks: the pictures, and the PDF's own words and page. */
async function shotOfMarks() {
  if (!marks.length || !doc) return null;
  await drawVisible();
  const list = marks.map(local);
  const box = marksBounds(list);
  const shot = shotFrom(snapshot(), ([x, y]) => [x * DPR, y * DPR], box, list);
  if (!shot) return null;
  // The words are read from the mark itself (the picture's area is padded for context); a thin
  // underline means the line just above it.
  const own = marksBounds(list.map((m) => (m.exact ? { tool: "box", points: [[m.exact.left, m.exact.top], [m.exact.right, m.exact.bottom]] } : m)));
  const thin = own.bottom - own.top < 30 && !list.every((m) => m.exact);
  const exact = { left: own.left - 2, right: own.right + 2, top: thin ? own.top - 34 : own.top - 2, bottom: own.bottom + 2 };
  const under = pagesUnder(exact);
  shot.pdf = { kind: "mark", name: doc.name, pages: pageLabel(under), marked: await wordsUnder(exact), page: await pageWords(under) };
  return { shot, box };
}

// ── explain, ask, lesson ──────────────────────────────────────────────────────────────────────

async function explainMarks() {
  if (!marks.length || !doc) return false;
  pop.hidden = true;
  const got = await shotOfMarks();
  if (!got) return false;
  explained = true;
  const box = { left: got.box.left, right: got.box.right, top: got.box.top + BAR, bottom: got.box.bottom + BAR };
  board.explain(got.shot, { box, W: innerWidth, H: innerHeight });
  makeRoomFor(got.box);
  startListening();
  return true;
}

/** A question about the page in view, with nothing marked. */
async function askPage(question) {
  const q = String(question ?? "").trim();
  if (!q || !doc) return false;
  await drawVisible();
  const W = pagesEl.clientWidth;
  const H = pagesEl.clientHeight;
  const view = { left: 40, right: W - 40, top: 10, bottom: H - 10 };
  const shot = shotFrom(snapshot(), ([x, y]) => [x * DPR, y * DPR], view, []);
  if (!shot) return false;
  const under = pagesUnder({ left: 0, right: W, top: H * 0.1, bottom: H * 0.9 });
  shot.pdf = { kind: "page", name: doc.name, pages: pageLabel(under), marked: "", page: await pageWords(under) };
  clearMarks();
  // The board stands at the right of the screen.
  board.explain(shot, { question: q, title: q, box: { left: innerWidth - 12, right: innerWidth - 10, top: BAR + 80, bottom: BAR + 90 }, W: innerWidth, H: innerHeight });
  // The page's text column makes room, as for a mark.
  const first = pagesUnder({ left: 0, right: W, top: H * 0.1, bottom: H * 0.9 })[0];
  if (first) {
    const r = first.box.getBoundingClientRect();
    const pr = pagesEl.getBoundingClientRect();
    makeRoomFor({ left: r.left - pr.left, right: r.right - pr.left - r.width * 0.08, top: 0, bottom: H });
  }
  startListening();
  return true;
}

/**
 * THE PAGE MAKES ROOM FOR THE BOARD: the board stands at the right edge, so the pages slide left just
 * far enough for `box` (local pixels) to end before it. The ink slides with them (marks stay on).
 */
function slidePages(px) {
  slid = Math.max(0, Math.round(px));
  for (const el of [pagesEl, inkCanvas]) el.style.transform = slid ? `translateX(${-slid}px)` : "";
  placePop();
}
function makeRoomFor(box) {
  // On a phone the board is a sheet at the bottom: nothing to slide.
  if (innerWidth < 700) return;
  requestAnimationFrame(() => {
    const boardLeft = board.el.getBoundingClientRect().left;
    if (!board.isOpen || !boardLeft) return;
    // Local pixels move with the pages, so on the screen the box is at local − slide.
    const need = box.right + 24 - boardLeft;
    // Never so far that the marked part's left edge goes off the screen.
    slidePages(Math.min(Math.max(0, need), Math.max(0, box.left - 16)));
  });
}

function startListening() {
  if (micWanted()) listener.start();
  else board.setMic("off");
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n).replace(/\s+\S*$/, "")}…` : s);

/**
 * "Make a lesson" / "Practice": the file and what was marked go to the front page, which opens the
 * planning chat with them, as if the student had attached the PDF and typed the request.
 */
async function handOff(mode, scope) {
  if (!doc) return;
  let text;
  if (scope === "all") {
    text = mode === "practice" ? "Practice questions on this whole PDF." : "Teach me this whole PDF.";
  } else {
    // What it is about: her name for it if she has explained it, else the marked words.
    let marked = "";
    let pages = String(pageInView());
    if (marks.length) {
      const got = await shotOfMarks();
      marked = got?.shot.pdf.marked ?? "";
      pages = got?.shot.pdf.pages ?? pages;
    } else if (board.current?.shot?.pdf) {
      marked = board.current.shot.pdf.marked;
      pages = board.current.shot.pdf.pages;
    }
    const concept = board.isOpen && board.current?.concept && !/^unclear$/i.test(board.current.concept) ? board.current.concept : "";
    const ask = mode === "practice" ? "Practice questions on" : "Teach me a whole lesson on";
    const words = clip(marked.replace(/\s+/g, " "), 400);
    // Her name for it when she has explained it; else the marked words say what it is.
    if (concept) text = `${ask} "${concept}" from page ${pages} of this PDF.${words ? ` The part I marked: "${words}"` : ""}`;
    else text = `${ask} the part I marked on page ${pages} of this PDF${words ? `: "${words}"` : "."}`;
  }
  if (doc.unsaved || !(await getFile(doc.id).catch(() => null))) {
    return toast("This browser couldn't keep the PDF for the lesson. On the front page, attach it and say what to teach.", 7000);
  }
  try {
    sessionStorage.setItem(HANDOFF_KEY, JSON.stringify({ id: doc.id, text, mode, at: Date.now() }));
  } catch {
    return toast("Couldn't pass the PDF to the lesson. On the front page, attach it and say what to teach.", 7000);
  }
  board.close();
  window.__readerHandoff = { text, mode };
  if (params.has("selftest")) return;
  location.href = "/";
}

pop.addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (act === "explain") explainMarks();
  else if (act === "lesson") handOff("lesson", "mark");
  else if (act === "practice") handOff("practice", "mark");
  else if (act === "cancel") clearMarks();
});
$("#board").addEventListener("click", (e) => {
  if (e.target.closest('[data-reader="lesson"]')) handOff("lesson", "mark");
});
$(".r-ask").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = e.target.q;
  if (askPage(input.value)) input.value = "";
  input.blur();
});

// ── help, buttons, keys, dropping a file ──────────────────────────────────────────────────────

const HELP_SEEN = "aria.reader.help.seen";
function toggleHelp(show = $(".r-help").hidden) {
  $(".r-help").hidden = !show;
  if (!show) {
    try {
      localStorage.setItem(HELP_SEEN, "1");
    } catch {
      // Private storage: it shows again next time.
    }
    pagesEl.focus({ preventScroll: true });
  }
}
function firstHelp() {
  let seen = false;
  try {
    seen = localStorage.getItem(HELP_SEEN) === "1";
  } catch {
    // Private storage: shown.
  }
  if (!seen && !params.has("selftest")) toggleHelp(true);
}

const fileInput = $("#file");
const pick = () => fileInput.click();
fileInput.addEventListener("change", () => {
  const f = fileInput.files?.[0];
  fileInput.value = "";
  if (f) openPdf(f);
});

document.addEventListener("click", (e) => {
  const act = e.target.closest("[data-act]")?.dataset.act;
  if (!act || e.target.closest(".r-pop, #board")) return;
  if (act === "open") pick();
  else if (act === "keys") toggleHelp();
  else if (act === "lesson-all") handOff("lesson", "all");
});

addEventListener("keydown", (e) => {
  const typing = e.target.closest?.("input, textarea, [contenteditable]");
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key.toLowerCase() === "o") {
    e.preventDefault();
    return pick();
  }
  if (e.key === "Escape") {
    if (typing) return e.target.blur();
    if (!$(".r-help").hidden) return toggleHelp(false);
    if (!big.hidden) return big.click();
    if (marks.length || drawing) return clearMarks();
    if (board.isOpen) return board.close();
    return;
  }
  if (typing || mod || e.altKey || !doc) return;
  const k = e.key;
  if (k === "Enter" && marks.length && !explained) return void (e.preventDefault(), explainMarks());
  if (["1", "2", "3"].includes(k)) return pickTool(TOOLS[Number(k) - 1]);
  if (k === "Backspace" && marks.length) return void (e.preventDefault(), undoMark());
  if (k === "l" || k === "L") return void handOff("lesson", marks.length || board.isOpen ? "mark" : "all");
  if (k === "p" || k === "P") return void handOff("practice", marks.length || board.isOpen ? "mark" : "all");
  if (k === "/") return void (e.preventDefault(), $(".r-ask input").focus());
  if (k === "?") return toggleHelp();
  if (k === "+" || k === "=") return zoomStep(1);
  if (k === "-" || k === "_") return zoomStep(-1);
  if (k === "0") return setZoom(1);
});

let dragDepth = 0;
addEventListener("dragenter", (e) => {
  if (![...(e.dataTransfer?.types ?? [])].includes("Files")) return;
  dragDepth++;
  $(".r-drop").hidden = false;
});
addEventListener("dragleave", () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) $(".r-drop").hidden = true;
});
addEventListener("dragover", (e) => e.preventDefault());
addEventListener("drop", (e) => {
  e.preventDefault();
  dragDepth = 0;
  $(".r-drop").hidden = true;
  const f = [...(e.dataTransfer?.files ?? [])][0];
  if (f) openPdf(f);
});

// ── start ─────────────────────────────────────────────────────────────────────────────────────

async function showEmpty() {
  $(".r-empty").hidden = false;
  pagesEl.hidden = true;
  const list = await listFiles().catch(() => []);
  const ul = $(".r-recent ul");
  ul.replaceChildren(
    ...list.map((f) => {
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      const name = document.createElement("span");
      name.textContent = f.name.replace(/\.pdf$/i, "");
      const at = document.createElement("span");
      at.textContent = `page ${f.page ?? 1}`;
      b.append(name, at);
      b.onclick = () => openSaved(f.id);
      li.append(b);
      return li;
    }),
  );
  $(".r-recent").hidden = !list.length;
}

async function openSaved(id) {
  const saved = await getFile(id).catch(() => null);
  if (!saved?.blob) return false;
  await openPdf(new File([saved.blob], saved.name, { type: "application/pdf" }), { id, page: saved.page });
  return true;
}

// While the board is open the page's own ask box steps aside (on a phone the board sits over it).
new MutationObserver(() => document.body.classList.toggle("board-open", board.isOpen)).observe(board.el, { attributes: true, attributeFilter: ["hidden"] });

sizeInk();
(async () => {
  // The desktop app's "Open PDF…" (⌘O / Ctrl+O, or a PDF opened with Aria) hands the file over here.
  const desk = window.ariaDesktop;
  desk?.onPdf?.((f) => f && openPdf(new File([f.data], f.name, { type: "application/pdf" })));
  const fromApp = await desk?.takePdf?.().catch(() => null);
  if (fromApp) return openPdf(new File([fromApp.data], fromApp.name, { type: "application/pdf" }));
  const id = params.get("id");
  if (id && (await openSaved(id))) return;
  showEmpty();
})();

// Hooks for the free self-test (scripts/qa/.probe/reader-e2e.mts).
if (params.has("selftest")) {
  window.__reader = {
    ready: () => Boolean(doc && doc.pages[0]?.canvas),
    pages: () => doc?.pages.length ?? 0,
    pageInView,
    goToPage: (n) => goToPage(n, false),
    marks: () => marks.length,
    popShown: () => !pop.hidden,
    explain: explainMarks,
    askPage,
    handOff,
    lastShot: async () => (await shotOfMarks())?.shot.pdf ?? null,
    board: () => ({ open: board.isOpen, title: board.p.title.textContent, text: board.p.text.textContent, textmode: board.el.classList.contains("textmode"), sketch: Boolean(board.sketchView), shown: window.__readerShown ?? null }),
    zoom: () => zoom,
    // A box mark by fractions of a page's width and height (tests that need a known spot).
    markBox: (n, l, t, r, b) => {
      const p = doc?.pages[n - 1];
      if (!p) return false;
      const [x, y, w, h] = [p.box.offsetLeft, p.box.offsetTop, p.box.offsetWidth, p.box.offsetHeight];
      marks.push({ tool: "box", points: boxPoints({ left: x + l * w, right: x + r * w, top: y + t * h, bottom: y + b * h }, 0, 6) });
      drawInk();
      placePop();
      return true;
    },
    // Is what was marked clear of the board? (screen pixels)
    clearOfBoard: () => {
      if (!marks.length || !board.isOpen) return null;
      const b = marksBounds(marks.map(local));
      const r = board.el.getBoundingClientRect();
      return { markLeft: Math.round(b.left - slid), markRight: Math.round(b.right - slid), boardLeft: Math.round(r.left), slid };
    },
  };
}

// Open PDF (1.3.0), checked from inside the real app (main.js) against a local Aria: the menu item,
// a PDF opened with Aria (the Mac's open-file event) going straight into the reader, a second PDF
// while the reader is open, and the front page's PDF door seeing the app.
// Run: ARIA_URL=http://localhost:3000 npm run test:pdf -- <a.pdf> <b.pdf>
// (needs a local Aria; frontend/web/.env.local signs a test student in, the secret is never printed)
const electron = require("electron");
const { app, BrowserWindow, Menu, session } = electron;
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const crypto = require("node:crypto");

process.env.ARIA_SCREEN_SELFTEST = "1"; // no tray, no global shortcut, overlay off screen
const [PDF_A, PDF_B] = process.argv.slice(-2).filter((a) => /\.pdf$/i.test(a));
const shots = path.join(os.homedir(), "aria-qa-images", "desktop-app");
fs.mkdirSync(shots, { recursive: true });
const results = [];
const errors = [];
const allLogs = [];
const check = (name, ok, detail = "") => results.push(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.on("web-contents-created", (_e, contents) => {
  contents.on("console-message", (event) => {
    allLogs.push(`${event.level}: ${event.message}`.slice(0, 200));
    if ((event.level === "error" || event.level === 3) && !/favicon|404/.test(event.message)) errors.push(`${event.message}`.slice(0, 240));
  });
});

require("../main.js");

function testToken() {
  const env = fs.readFileSync(path.join(__dirname, "..", "..", "frontend", "web", ".env.local"), "utf8");
  const secret = /^AUTH_SECRET=(.*)$/m.exec(env)?.[1]?.replace(/^["']|["']$/g, "");
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: "HS256" })}.${b64({ email: "x@example.com", sub: "c82ec597-f14f-4849-a512-6549f14d5919", iat: now, exp: now + 3600 })}`;
  return `${body}.${crypto.createHmac("sha256", secret).update(body).digest("base64url")}`;
}

async function until(fn, ms = 30000) {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (await fn().catch(() => false)) return Date.now() - t;
    await wait(200);
  }
  return -1;
}

app.whenReady().then(async () => {
  await wait(800);
  const marks = require("../screen.js");
  const win = BrowserWindow.getAllWindows().find((w) => !marks.isOverlay(w.webContents));
  const js = (code) => win.webContents.executeJavaScript(code);
  const base = process.env.ARIA_URL || "";
  await session.defaultSession.cookies.set({ url: base, name: "aria_access", value: testToken(), path: "/" });

  // The menu.
  const items = [];
  const walk = (menu) => menu?.items.forEach((i) => (items.push(i), walk(i.submenu)));
  walk(Menu.getApplicationMenu());
  const item = items.find((i) => i.label === "Open PDF…");
  check("menu has Open PDF… with Cmd/Ctrl+O", Boolean(item) && item.accelerator === "CmdOrCtrl+O", item?.accelerator ?? "missing");

  // A PDF opened with Aria (Finder's Open With, or dropped on the Dock icon).
  app.emit("open-file", { preventDefault() {} }, PDF_A);
  const nameA = path.basename(PDF_A).replace(/\.pdf$/i, "");
  const t1 = await until(async () => (await js(`document.querySelector(".r-page-box canvas") && document.querySelector(".r-name")?.textContent`)) === nameA);
  check("a PDF opened with Aria goes straight into the reader", t1 >= 0, `${t1} ms, ${win.webContents.getURL().replace(base, "")}`);
  check("the app's bridge is on Aria's page", await js(`typeof window.ariaDesktop?.takePdf === "function"`));
  check("the handed-over PDF is taken once", (await js(`window.ariaDesktop.takePdf()`)) === null);
  await wait(800);
  fs.writeFileSync(path.join(shots, "pdf-1-opened-with-aria.png"), (await win.webContents.capturePage()).toPNG());

  // A second PDF while the reader is open: it swaps in place.
  if (PDF_B) {
    app.emit("open-file", { preventDefault() {} }, PDF_B);
    const nameB = path.basename(PDF_B).replace(/\.pdf$/i, "");
    const t2 = await until(async () => (await js(`document.querySelector(".r-page-box canvas") && document.querySelector(".r-name")?.textContent`)) === nameB);
    check("a second PDF replaces the first in the open reader", t2 >= 0, `${t2} ms; shows "${await js(`document.querySelector(".r-name")?.textContent + " / toast: " + (document.querySelector(".r-toast")?.hidden ? "" : document.querySelector(".r-toast")?.textContent)`)}"`);
    await wait(800);
    fs.writeFileSync(path.join(shots, "pdf-2-second-pdf.png"), (await win.webContents.capturePage()).toPNG());
  }

  // The front page in the app: the PDF door, with the app's ⌘O hint.
  await win.loadURL(base);
  const t3 = await until(async () => js(`[...document.querySelectorAll("button")].some((b) => b.innerText.trim() === "PDF")`), 90000);
  check("front page shows the PDF door in the app", t3 >= 0, `${t3} ms`);
  if (t3 >= 0) {
    await js(`[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "PDF").click()`);
    await wait(700);
    const panel = await js(`document.querySelector("#pdf-reader-door")?.innerText ?? ""`);
    check("the door says the app's shortcut", /(⌘ O|Ctrl \+ O) anywhere in Aria/.test(panel), panel.replace(/\s+/g, " ").slice(0, 120));
    fs.writeFileSync(path.join(shots, "pdf-3-door-in-app.png"), (await win.webContents.capturePage()).toPNG());
  }

  console.log(results.join("\n"));
  console.log(errors.length ? `PAGE ERRORS: ${errors.join(" | ")}` : "no page errors");
  console.log(`${results.filter((r) => r.startsWith("PASS")).length}/${results.length} passed`);
  app.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
});

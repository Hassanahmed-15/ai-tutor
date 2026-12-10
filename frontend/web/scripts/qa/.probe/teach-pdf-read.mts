// A teacher's PDF read the way the planning chat reads it (POST /api/planner/attach as the QA teacher), then what the
// lesson will be built from: content blocks per page, and a page's description. No lesson is built. Cost: the page
// reading (vision on scanned/garbled pages, and for a teacher, on diagram-only pages). Usage: <pdf path> [page to show]
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { SignJWT } from "jose";
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject(process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919").setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(env.AUTH_SECRET));
const [path, showArg] = process.argv.slice(2);
const fd = new FormData();
fd.append("file", new Blob([readFileSync(path)], { type: "application/pdf" }), basename(path));
fd.append("purpose", "card");
const t0 = Date.now();
const r = await fetch("http://localhost:3000/api/planner/attach", { method: "POST", headers: { cookie: `aria_access=${tok}` }, body: fd });
const a = await r.json();
console.log(`attach ${r.status} in ${Math.round((Date.now() - t0) / 1000)} s: ${a.error ?? `${a.pageCount} pages, cost $${Number(a.costUsd ?? 0).toFixed(3)}`}`);
if (!r.ok) process.exit(1);
const full = await (await fetch(`http://localhost:3000/api/planner/attach/${a.id}`, { headers: { cookie: `aria_access=${tok}` } })).json();
const blocks = (full.sourceDocument?.contentBlocks ?? []) as Array<{ pageNumber?: number; text?: string; heading?: string }>;
const pages = new Map<number, number>();
for (const b of blocks) if (typeof b.pageNumber === "number") pages.set(b.pageNumber, (pages.get(b.pageNumber) ?? 0) + (b.text ?? "").length);
console.log(`blocks ${blocks.length}; pages with content ${pages.size} of ${a.pageCount}; empty pages: ${Array.from({ length: a.pageCount }, (_, i) => i + 1).filter((p) => !pages.has(p)).join(",") || "none"}`);
const show = Number(showArg ?? 6);
console.log(`page ${show}: ${blocks.filter((b) => b.pageNumber === show).map((b) => `${b.heading ? `[${b.heading}] ` : ""}${b.text}`).join(" / ").slice(0, 700)}`);

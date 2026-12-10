// < 5¢: the planning chat's first turns, as a TEACHER (/api/teach/planner/turn) and as a STUDENT (/api/planner/turn),
// from the same messages — to read that the teacher is asked about their class and the student path is unchanged.
import { readFileSync } from "node:fs";
import { SignJWT } from "jose";
const env = Object.fromEntries(readFileSync(".env.local", "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).replace(/^["']|["']$/g, "")]));
const tok = await new SignJWT({ email: "t@example.com" }).setProtectedHeader({ alg: "HS256" }).setSubject(process.env.QA_USER ?? "c82ec597-f14f-4849-a512-6549f14d5919").setIssuedAt().setExpirationTime("1h").sign(new TextEncoder().encode(env.AUTH_SECRET));
type Ui = { kind?: string; question?: string; options?: Array<{ label: string }> } | null;
type Resp = { reply?: string; ui?: Ui; slots: Record<string, unknown>; ready?: boolean; error?: string };
async function chat(path: string, label: string, first: string) {
  let slots: Record<string, unknown> = { mode: "lesson" };
  const history: Array<{ role: string; text: string }> = [];
  let text = first;
  console.log(`\n=== ${label}`);
  for (let turn = 0; turn < 3; turn++) {
    const r = await fetch(`http://localhost:3000${path}`, { method: "POST", headers: { cookie: `aria_access=${tok}`, "content-type": "application/json" }, body: JSON.stringify({ mode: "lesson", slots, history, message: { text }, attachments: [] }) });
    const d = (await r.json()) as Resp;
    if (!r.ok) { console.log(`  ${r.status} ${d.error}`); return; }
    const say = [d.reply, d.ui?.question].filter(Boolean).join(" | ");
    console.log(`  you: ${text}\n  Aria: ${say}${d.ui?.options?.length ? `\n    chips: ${d.ui.options.map((o) => o.label).join(" · ")}` : ""}${d.ready ? "  [READY]" : ""}`);
    history.push({ role: "student", text }, { role: "aria", text: say });
    slots = d.slots;
    if (d.ready || !d.ui?.options?.length) return;
    text = d.ui.options[0].label;
  }
}
const first = process.argv[2] ?? "Photosynthesis";
await chat("/api/teach/planner/turn", "TEACHER", first);
if (!process.env.TEACHER_ONLY) await chat("/api/planner/turn", "STUDENT", first);

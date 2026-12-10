import "server-only";
import { NextResponse } from "next/server";
import { caller } from "./server";
import { getClass, teacherProfile } from "./store";
import { isCode, type TeachClass } from "./classRules";

/** The signed-in teacher and one of their classes (by its code), or the response to send instead. */
export async function teacherAndClass(code: string): Promise<{ me: { id: string; name: string; email: string }; teacherName: string; cls: TeachClass } | NextResponse> {
  const me = await caller();
  if (!me) return NextResponse.json({ error: "Please sign in again." }, { status: 401 });
  const cls = isCode(code) ? await getClass(me.id, code) : null;
  if (!cls) return NextResponse.json({ error: "That class was not found." }, { status: 404 });
  const profile = await teacherProfile(me.id).catch(() => null);
  return { me, teacherName: profile?.displayName || me.name, cls };
}

/** The address the teacher's browser used (behind Azure's proxy: the forwarded host and protocol; locally: http). */
export function originOf(req: Request): string {
  const url = new URL(req.url);
  const host = req.headers.get("x-forwarded-host");
  if (!host) return url.origin;
  const proto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() || url.protocol.replace(":", "");
  return `${proto}://${host}`;
}

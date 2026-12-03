import "server-only";
import { lessonCaller } from "@/lib/auth";
import { ownerSession, phoneSession } from "./session";
import type { CaptureSession } from "./rules";

/**
 * WHO MAY SEE A CAPTURE'S PAGES: the phone (its token header) or the signed-in student who made the code (the computer:
 * since 2026-12-03 it shows every page big and crops it too). Anyone else gets a 404, so a capture id alone reveals nothing.
 */
export async function phoneOrOwner(request: Request, id: string): Promise<{ session: CaptureSession; by: "phone" | "owner" } | { error: string; status: number }> {
  const token = request.headers.get("x-capture-token");
  if (token) {
    const found = await phoneSession(id, token);
    return "error" in found ? found : { session: found.session, by: "phone" };
  }
  const auth = await lessonCaller();
  if (!auth) return { error: "Authentication required.", status: 401 };
  const session = await ownerSession(id, auth.userId);
  return session ? { session, by: "owner" } : { error: "No such capture.", status: 404 };
}

import "server-only";
import { lessonCaller } from "@/lib/auth";
import { databaseConfigured, users, type UserDoc } from "@/lib/db/cosmos";

/** Who is calling, with the name to show (their profile's display name, else username, else their email's name). */
export async function caller(): Promise<{ id: string; email: string; name: string } | null> {
  const who = await lessonCaller();
  if (!who) return null;
  let name = "";
  if (databaseConfigured()) {
    try {
      const { resource } = await users().item(who.userId, who.userId).read<UserDoc>();
      const p = resource?.profile as { displayName?: string } | undefined;
      name = p?.displayName?.trim() || resource?.username || "";
    } catch { /* name from the email below */ }
  }
  return { id: who.userId, email: who.email, name: name || who.email.split("@")[0] || "Student" };
}

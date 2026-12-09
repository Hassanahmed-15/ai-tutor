import "server-only";
import { lessonCaller } from "@/lib/auth";
import { databaseConfigured, users, type UserDoc } from "@/lib/db/cosmos";

/** Who is calling, with the name to show (their profile's display name, else username, else their email's name). */
export async function caller(): Promise<{ id: string; email: string; name: string; displayName: string } | null> {
  const who = await lessonCaller();
  if (!who) return null;
  let name = "";
  let displayName = "";
  if (databaseConfigured()) {
    try {
      const { resource } = await users().item(who.userId, who.userId).read<UserDoc>();
      const p = resource?.profile as { displayName?: string } | undefined;
      displayName = p?.displayName?.trim() || "";
      name = displayName || resource?.username || "";
    } catch { /* name from the email below */ }
  }
  // `name` always says who it is (a report row); `displayName` only a name they gave (not a username).
  return { id: who.userId, email: who.email, name: name || who.email.split("@")[0] || "Student", displayName };
}

/** The account is a teacher's (UserDoc.profile.role): the student app sends them to /teach from now on. */
export async function markTeacher(userId: string): Promise<void> {
  if (!databaseConfigured()) return;
  try {
    const { resource } = await users().item(userId, userId).read<UserDoc>();
    if (!resource || resource.profile?.role === "teacher") return;
    await users().item(userId, userId).replace({ ...resource, profile: { ...resource.profile, role: "teacher" } });
  } catch (e) {
    console.warn("[teach] could not mark the account as a teacher's:", e);
  }
}

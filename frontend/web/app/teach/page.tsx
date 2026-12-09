"use client";

import { AuthGate } from "@/components/auth/AuthGate";
import { TeacherHome } from "@/components/teach/TeacherHome";

/** /teach — Teacher mode's home (components/teach/TeacherHome.tsx), behind sign-in like the rest of Aria. */
export default function TeachPage() {
  return <AuthGate audience="teacher"><TeacherHome /></AuthGate>;
}

"use client";

import { AuthGate } from "@/components/auth/AuthGate";
import { ClassesPage } from "@/components/teach/ClassesPage";

/** /teach/classes — the teacher's classes (components/teach/ClassesPage.tsx). */
export default function TeachClassesPage() {
  return <AuthGate audience="teacher"><ClassesPage /></AuthGate>;
}

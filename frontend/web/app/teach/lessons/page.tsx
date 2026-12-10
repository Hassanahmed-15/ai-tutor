"use client";

import { AuthGate } from "@/components/auth/AuthGate";
import { LessonsPage } from "@/components/teach/LessonsPage";

/** /teach/lessons — every lesson the teacher made or copied (components/teach/LessonsPage.tsx). */
export default function TeachLessonsPage() {
  return <AuthGate audience="teacher"><LessonsPage /></AuthGate>;
}

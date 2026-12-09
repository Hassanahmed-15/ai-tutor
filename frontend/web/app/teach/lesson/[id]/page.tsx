"use client";

import { use } from "react";
import { AuthGate } from "@/components/auth/AuthGate";
import { LessonStudio } from "@/components/teach/LessonStudio";

/** /teach/lesson/[id] — the Lesson Studio for one of the teacher's lessons (components/teach/LessonStudio.tsx). */
export default function StudioPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AuthGate audience="teacher"><LessonStudio id={id} /></AuthGate>;
}

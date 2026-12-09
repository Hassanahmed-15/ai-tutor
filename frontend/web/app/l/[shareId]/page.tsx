"use client";

import { use } from "react";
import { AuthGate } from "@/components/auth/AuthGate";
import { SharedLesson } from "@/components/teach/SharedLesson";

/** /l/[shareId] — a teacher's shared lesson (components/teach/SharedLesson.tsx); students sign in to open it. */
export default function SharedLessonPage({ params }: { params: Promise<{ shareId: string }> }) {
  const { shareId } = use(params);
  return <AuthGate audience="link"><SharedLesson shareId={shareId} /></AuthGate>;
}

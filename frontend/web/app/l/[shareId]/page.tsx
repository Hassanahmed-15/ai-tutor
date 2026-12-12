"use client";

import { use } from "react";
import { AuthGate } from "@/components/auth/AuthGate";
import { SharedLesson, SharedLessonSignedOut } from "@/components/teach/SharedLesson";

/** /l/[shareId] — a teacher's shared lesson (components/teach/SharedLesson.tsx); students sign in to open it, from its cover. */
export default function SharedLessonPage({ params }: { params: Promise<{ shareId: string }> }) {
  const { shareId } = use(params);
  return <AuthGate audience="link" signedOut={(done) => <SharedLessonSignedOut shareId={shareId} onAuthenticated={done} />}><SharedLesson shareId={shareId} /></AuthGate>;
}

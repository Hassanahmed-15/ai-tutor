"use client";

import { use } from "react";
import { AuthGate } from "@/components/auth/AuthGate";
import { ClassPage } from "@/components/teach/ClassPage";

/** /teach/classes/[code] — one class: assignments, students, marks (components/teach/ClassPage.tsx). */
export default function TeachClassPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  return <AuthGate audience="teacher"><ClassPage code={code} /></AuthGate>;
}

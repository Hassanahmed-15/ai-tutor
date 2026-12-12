"use client";

import { AuthGate } from "@/components/auth/AuthGate";
import { VivasPage } from "@/components/teach/VivasPage";

/** /teach/vivas — the teacher's vivas (components/teach/VivasPage.tsx). */
export default function TeachVivasPage() {
  return <AuthGate audience="teacher"><VivasPage /></AuthGate>;
}

"use client";

import { AuthGate } from "@/components/auth/AuthGate";
import { SchoolPage } from "@/components/teach/SchoolPage";

/** /teach/school — the teacher's school space and its shared lesson library (components/teach/SchoolPage.tsx). */
export default function TeachSchoolPage() {
  return <AuthGate audience="teacher"><SchoolPage /></AuthGate>;
}

"use client";

import { use } from "react";
import { ParentReportView } from "@/components/teach/ParentReportView";

/** /r/[token] — a student's progress for their parents, by the teacher's private link; no sign-in. */
export default function ParentReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  return <ParentReportView token={token} />;
}

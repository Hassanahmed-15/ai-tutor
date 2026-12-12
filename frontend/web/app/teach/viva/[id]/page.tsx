"use client";

import { use } from "react";
import { AuthGate } from "@/components/auth/AuthGate";
import { VivaStudio } from "@/components/teach/VivaStudio";

/** /teach/viva/[id] — one viva: its questions (made with Aria), settings, link and results (components/teach/VivaStudio.tsx). */
export default function VivaStudioPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <AuthGate audience="teacher"><VivaStudio id={id} /></AuthGate>;
}

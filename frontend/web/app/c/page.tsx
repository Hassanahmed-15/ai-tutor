"use client";

import { AuthGate } from "@/components/auth/AuthGate";
import { MyClasses } from "@/components/teach/ClassJoin";

/** /c — the student's classes, and a box to join one with its code (components/teach/ClassJoin.tsx). */
export default function MyClassesPage() {
  return <AuthGate audience="link"><MyClasses /></AuthGate>;
}

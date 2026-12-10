"use client";

import { use } from "react";
import { AuthGate } from "@/components/auth/AuthGate";
import { ClassJoin } from "@/components/teach/ClassJoin";

/** /c/[code] — a student joins their teacher's class, then sees what is due (components/teach/ClassJoin.tsx). */
export default function ClassJoinPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  return <AuthGate audience="link"><ClassJoin code={code} /></AuthGate>;
}

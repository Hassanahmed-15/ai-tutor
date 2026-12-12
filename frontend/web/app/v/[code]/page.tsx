"use client";

import { use } from "react";
import { AuthGate } from "@/components/auth/AuthGate";
import { VivaRoom, VivaSignedOut } from "@/components/teach/VivaRoom";

/** /v/[code] — a teacher's viva (components/teach/VivaRoom.tsx); students sign in to sit it. */
export default function VivaPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params);
  const c = code.toUpperCase();
  return <AuthGate audience="link" signedOut={(done) => <VivaSignedOut code={c} onAuthenticated={done} />}><VivaRoom code={c} /></AuthGate>;
}

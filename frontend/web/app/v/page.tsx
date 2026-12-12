"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Mic } from "lucide-react";

/** /v — a student types the 6-letter viva code their teacher gave them. */
export default function VivaCodePage() {
  const router = useRouter();
  const [code, setCode] = useState("");
  const ok = /^[A-HJ-NP-Z2-9]{6}$/.test(code);
  return (
    <main className="grid min-h-[100dvh] place-items-center bg-[var(--page)] px-6 text-[var(--text)]">
      <form onSubmit={(e) => { e.preventDefault(); if (ok) router.push(`/v/${code}`); }} className="w-full max-w-[380px] text-center">
        <Mic size={30} className="mx-auto text-[var(--accent)]" aria-hidden="true" />
        <h1 className="mt-3 text-[1.6rem] font-bold">Join a viva</h1>
        <p className="mt-1 text-[0.92rem] text-[var(--text-muted)]">Type the 6-letter code from your teacher.</p>
        <input value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6))} autoFocus inputMode="text" autoCapitalize="characters" placeholder="ABC123" className="mt-5 w-full rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] px-4 py-3.5 text-center font-mono text-[1.6rem] tracking-[0.3em] outline-none focus:border-[var(--accent)]" aria-label="Viva code" />
        <button type="submit" disabled={!ok} className="mt-4 w-full rounded-full bg-[var(--accent)] py-3.5 text-[1.02rem] font-semibold text-[var(--accent-on)] disabled:opacity-50">Open the viva</button>
      </form>
    </main>
  );
}

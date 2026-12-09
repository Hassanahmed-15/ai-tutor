"use client";

/**
 * THE TEACHER APP'S FRONT DOOR (/teach signed out; components/auth/AuthGate.tsx audience "teacher"). What a teacher gets,
 * in three lines, and the same sign-up / sign-in form as the student app (AuthScreen) beside it. Students are pointed
 * back to the student app.
 */
import Link from "next/link";
import { CheckCircle2, GraduationCap } from "lucide-react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { AriaMark } from "@/components/brand/AriaMark";

const POINTS = [
  "Turn a topic, your PDF or your slides into a lesson Aria teaches on the board, in your voice.",
  "Change anything by chat: “add an example”, “make board 3 simpler”, “write an exercise”.",
  "Share one link with your class and see who watched, how far, and how they did.",
];

export function TeacherWelcome({ onAuthenticated }: { onAuthenticated: () => void }) {
  return (
    <main className="min-h-[100dvh] bg-[var(--page)] text-[var(--text)]" data-teacher-welcome="">
      <header className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
        <span className="inline-flex items-center gap-2 font-semibold"><AriaMark size={30} label="Aria" /> Aria <span className="rounded-full bg-[var(--accent-soft)] px-2 py-0.5 text-[0.75rem] text-[var(--accent)]">for teachers</span></span>
        <Link href="/" className="text-[0.88rem] text-[var(--text-muted)] underline-offset-4 hover:underline">I&apos;m a student</Link>
      </header>
      <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 pb-16 pt-6 sm:px-6 lg:grid-cols-[1.1fr_minmax(0,440px)] lg:pt-14">
        <section>
          <GraduationCap size={34} className="text-[var(--accent)]" aria-hidden="true" />
          <h1 className="mt-4 text-[2.3rem] font-bold leading-[1.08] tracking-[-0.02em] sm:text-[3rem]">Your lessons, taught by Aria.</h1>
          <p className="mt-4 max-w-[34rem] text-[1.05rem] text-[var(--text-muted)]">Make a lesson in minutes, check it, share it with your class.</p>
          <ul className="mt-8 flex max-w-[34rem] flex-col gap-3.5">
            {POINTS.map((p) => (
              <li key={p} className="flex items-start gap-3 text-[0.98rem]"><CheckCircle2 size={19} className="mt-0.5 shrink-0 text-[var(--accent)]" aria-hidden="true" />{p}</li>
            ))}
          </ul>
        </section>
        <div className="rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-2 shadow-[0_30px_60px_-40px_var(--accent)]">
          <AuthScreen embedded initialMode="signup" note="Teacher account: you'll set up your class profile next." onAuthenticated={onAuthenticated} />
        </div>
      </div>
    </main>
  );
}

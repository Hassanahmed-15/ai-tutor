"use client";

/**
 * THE TEACHER APP'S FRONT DOOR (/teach signed out; components/auth/AuthGate.tsx audience "teacher"). One centred page:
 * what a teacher gets (three rows and a small picture of a shared lesson's report) beside one card with the same
 * sign-up / sign-in form as the student app (AuthScreen), worded for teachers. A student who already has an Aria
 * account signs in with it here and adds Teacher mode to it (the form offers that when their email is taken).
 */
import Link from "next/link";
import { GraduationCap, Link2, MessagesSquare, Presentation, Users } from "lucide-react";
import { AuthScreen } from "@/components/auth/AuthScreen";
import { AriaMark } from "@/components/brand/AriaMark";

const POINTS = [
  { icon: Presentation, title: "From a topic, your PDF or your slides", text: "Aria teaches it on the board, in your own voice if you like." },
  { icon: MessagesSquare, title: "Change anything by chat", text: "“Add an example”, “make board 3 simpler”, “write an exercise”." },
  { icon: Link2, title: "One link for your class", text: "See who watched, how far they got, and how they did." },
];

export function TeacherWelcome({ onAuthenticated }: { onAuthenticated: () => void }) {
  return (
    <main className="relative min-h-[100dvh] overflow-hidden bg-[var(--page)] text-[var(--text)]" data-teacher-welcome="">
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: "radial-gradient(40% 45% at 80% 25%, var(--accent-soft), transparent 70%), radial-gradient(35% 40% at 10% 85%, var(--accent-soft), transparent 70%)" }} />
      <header className="relative mx-auto flex h-16 w-full max-w-[1080px] items-center justify-between px-5">
        <span className="inline-flex items-center gap-2 text-[1.02rem] font-semibold"><AriaMark size={30} label="Aria" /> Aria <span className="rounded-full bg-[var(--accent-soft)] px-2.5 py-0.5 text-[0.78rem] font-semibold text-[var(--accent)]">for teachers</span></span>
        <Link href="/" className="rounded-full px-3 py-1.5 text-[0.88rem] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]">I&apos;m a student</Link>
      </header>
      <div className="relative mx-auto grid min-h-[calc(100dvh-64px)] w-full max-w-[1080px] items-center gap-10 px-5 pb-12 pt-4 lg:grid-cols-[minmax(0,1fr)_420px] lg:gap-14">
        <section>
          <p className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--surface)] px-3 py-1 text-[0.82rem] font-semibold text-[var(--text-muted)]"><GraduationCap size={15} className="text-[var(--accent)]" aria-hidden="true" /> For teachers and tutors</p>
          <h1 className="mt-4 text-[2.2rem] font-bold leading-[1.1] tracking-[-0.02em] sm:text-[2.8rem]">Your lessons, <span className="text-[var(--accent)]">taught by Aria.</span></h1>
          <p className="mt-3 max-w-[30rem] text-[1.02rem] text-[var(--text-muted)]">Make a lesson in minutes, check it, share it with your class.</p>
          <ul className="mt-7 flex max-w-[32rem] flex-col gap-4">
            {POINTS.map(({ icon: Icon, title, text }) => (
              <li key={title} className="flex items-start gap-3.5">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]"><Icon size={19} aria-hidden="true" /></span>
                <span><span className="block text-[0.98rem] font-semibold">{title}</span><span className="block text-[0.9rem] text-[var(--text-muted)]">{text}</span></span>
              </li>
            ))}
          </ul>
          {/* What a shared lesson's report looks like, so "see who watched" is concrete. */}
          <div className="mt-8 hidden max-w-[26rem] rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[0_24px_50px_-36px_var(--accent)] sm:block" aria-hidden="true">
            <p className="flex items-center gap-2 text-[0.82rem] font-semibold text-[var(--text-muted)]"><Users size={14} /> Photosynthesis · Grade 8</p>
            {[["Ali", 100], ["Sara", 82], ["Bilal", 64]].map(([n, p]) => (
              <div key={n} className="mt-2.5">
                <div className="flex justify-between text-[0.85rem]"><span>{n}</span><span className="tabular-nums text-[var(--text-muted)]">{p}% watched</span></div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--surface-2)]"><div className="h-full rounded-full bg-[var(--accent)]" style={{ width: `${p}%` }} /></div>
              </div>
            ))}
          </div>
        </section>
        <div className="w-full rounded-3xl border border-[var(--border)] bg-[var(--surface)] px-6 py-8 shadow-[0_30px_70px_-45px_var(--accent)] sm:px-8 [&>div]:mx-auto">
          <AuthScreen
            embedded
            initialMode="signup"
            titles={{ signup: "Create your teacher account", login: "Sign in to Aria for teachers" }}
            note="Already use Aria as a student? Sign in with that account and add Teacher mode to it."
            loginNote="Use your Aria account: you'll set up your teacher profile next."
            onAuthenticated={onAuthenticated}
          />
        </div>
      </div>
    </main>
  );
}

"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { WelcomePage } from "./WelcomePage";
import { TeacherWelcome } from "@/components/teach/TeacherWelcome";
import { OnboardingScreen } from "./OnboardingScreen";
import { SettingsScreen } from "./SettingsScreen";
import { AuthScreen } from "./AuthScreen";
import { AUTH_EXPIRED_EVENT } from "@/lib/spendTag";
import { AriaMark } from "@/components/brand/AriaMark";
import type { AccessibilityProfile, LearnerBasics } from "@/lib/db/cosmos";

export type SessionUser = {
  id: string;
  email: string;
  username: string;
  onboarded: boolean;
  /** Onboarding screen 1 (learner profile) not yet completed — see /api/auth/me. */
  needsLearnerProfile?: boolean;
  /** The "How do you like to learn?" screen not yet seen — see /api/auth/me. */
  needsPreferences?: boolean;
  hasPassword?: boolean;
  providers?: string[];
  createdAt?: string;
};

export type LearnerProfile = {
  displayName: string | null;
  age: number | null;
  accessibility: AccessibilityProfile | null;
  reducedMotion: boolean | null;
  captions: boolean | null;
  slowerPace: boolean | null;
  simplerLanguage: boolean | null;
  /** How much Aria teaches by default; the student's own words in a request override it. */
  teachingDepth?: TeachingDepth | null;
  notes: string | null;
  /** The learner profile's basics (onboarding screen 1; editable in settings). */
  learner?: LearnerBasics | null;
} | null;

export type TeachingDepth = "quick" | "balanced" | "deep" | "adaptive";

type AuthValue = {
  user: SessionUser | null;
  profile: LearnerProfile;
  /** Re-reads /api/auth/me. Call after anything that changes the account. */
  refresh: () => Promise<void>;
  openSettings: () => void;
};

const AuthContext = createContext<AuthValue>({
  user: null,
  profile: null,
  refresh: async () => {},
  openSettings: () => {},
});

/**
 * Read the signed-in account and its learning profile from anywhere below the gate.
 *
 * Safe to call when auth is disabled or nobody is signed in — it returns nulls rather than
 * throwing, so a component can personalise when it has data and render normally when it does not.
 */
/** "Use Aria as a student" from the teacher app: this tab stays in the student app. */
export function asStudent(): boolean {
  try { return window.sessionStorage.getItem("aria.asStudent") === "1"; } catch { return false; }
}

export function useAuth(): AuthValue {
  return useContext(AuthContext);
}

/**
 * Decides what a visitor sees: sign-in, onboarding, or the app.
 *
 * WHY A GATE RATHER THAN MIDDLEWARE. The app routes by swapping components on a `PageName`, not by
 * URL, so there are no paths for middleware to protect — one component owning the decision is the
 * honest shape for this architecture rather than a redirect scheme bolted onto a single route.
 *
 * SETTINGS LIVE HERE TOO. They are an overlay rather than a page for the same reason: there is no
 * URL to return from, and a student who opens settings mid-lecture must come back to the lecture
 * still running, not to a remounted player. This component already owns the session state settings
 * edits, so putting them anywhere else would mean a second copy of it.
 *
 * DEGRADES OPEN, DELIBERATELY. If no database is configured the gate steps aside and the tutor
 * works exactly as it did before. Auth was added to this product; making its absence break
 * everything would turn one misconfigured env var into a total outage, and the lecture pipeline
 * has no dependency on knowing who you are.
 */
/**
 * `audience` (owner 2026-12-10: "teachers and students get two different interfaces from sign-in"): "teacher" is the
 * teacher app (/teach): its own front door when signed out, and none of the student onboarding screens (it asks a
 * teacher its own questions). The student app ("student", the default) is exactly as it was, except that an account
 * marked as a teacher's is sent on to /teach (unless they chose "Use Aria as a student").
 */
export function AuthGate({ children, audience = "student", signedOut }: { children: React.ReactNode; audience?: "student" | "teacher" | "link"; /** What a signed-out visitor sees instead of the front door (a shared lesson link: its own cover). */ signedOut?: (onAuthenticated: () => void) => React.ReactNode }) {
  /**
   * "disabled" and "unavailable" both render the app with no account chrome, and they are separate
   * on purpose. "disabled" means the deployment genuinely has no database and never had accounts.
   * "unavailable" means it should have them and the endpoint is not answering — which used to be
   * indistinguishable from the first, so a broken backend presented itself as a deliberately
   * auth-free build. Same pixels, different truth; only the second says anything.
   */
  const [state, setState] = useState<"loading" | "anon" | "onboarding" | "ready" | "disabled" | "unavailable">("loading");
  const [user, setUser] = useState<SessionUser | null>(null);
  const [profile, setProfile] = useState<LearnerProfile>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [noticeDismissed, setNoticeDismissed] = useState(false);
  /*
   * THE SESSION ENDED WHILE THE APP WAS OPEN (QA report 2026-11-27, critical: the avatar and Settings still showed
   * the student signed in while every lesson call answered 401, so they answered all the planning questions and
   * then met "Authentication required" with no way to sign in). /api/auth/me was read once, at load. Now any 401
   * from the app's own API (lib/spendTag.ts) and coming back to the tab re-check it; when the account is really
   * gone, a sign-in dialog opens OVER the page — the plan, the answers and the lecture stay where they are.
   */
  const [expired, setExpired] = useState(false);
  const lastCheckRef = useRef(0);

  const refresh = useCallback(async () => {
    /*
     * A CEILING ON THE BOOT SCREEN.
     *
     * There was no timeout here, and this gate renders instead of the entire app — so a request
     * that never settled (Cosmos cold start, a hung proxy) left the student on the loading screen
     * indefinitely with no way forward. Eight seconds is well past a healthy response and well
     * short of the point where a person assumes the product is broken.
     *
     * The abort lands in the existing catch, which sets "unavailable" — a state that deliberately
     * degrades OPEN and renders the app. Timing out therefore shows the lesson, not an error page.
     */
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store", signal: controller.signal });
      /*
       * `res.ok` FIRST. Without it a 404 HTML page fails .json(), the catch yields {}, and {} reads
       * as `databaseConfigured: false` — so every auth control vanished silently and the app looked
       * like it had been built without accounts. That is exactly what happened when a stale route
       * cache 404'd every API endpoint: nothing on screen said anything was wrong.
       */
      if (!res.ok) return setState("unavailable");
      const data = await res.json().catch(() => null);
      if (!data) return setState("unavailable");
      // Only an explicit answer from a healthy endpoint counts as "this deployment has no accounts".
      if (!data.databaseConfigured) return setState("disabled");
      if (!data.user) return setState("anon");
      // A teacher's account opens the teacher app (they can still choose to use Aria as a student).
      // Only a teacher-only account: one that is ALSO a student (it did the student set-up) stays in the student app,
      // with Teacher mode one tap away in the sidebar.
      const studentToo = Boolean(data.user.onboarded) && !data.user.needsLearnerProfile;
      if (audience === "student" && (data.profile as { role?: string } | null)?.role === "teacher" && !studentToo && !asStudent()) {
        window.location.replace("/teach");
        return;
      }
      setUser(data.user);
      setProfile(data.profile ?? null);
      // Onboarding until every screen is done; an account from before a screen existed sees it once.
      // The teacher app asks its own questions instead.
      // A shared lesson link ("link") is for everyone: a teacher previewing their own is not sent away or onboarded.
      const teacher = (data.profile as { role?: string } | null)?.role === "teacher";
      setState(audience === "teacher" || (audience === "link" && teacher) || (data.user.onboarded && !data.user.needsLearnerProfile && !data.user.needsPreferences) ? "ready" : "onboarding");
    } catch {
      // Still degrades open — a network failure must not lock a student out of a lesson they were
      // mid-way through — but it is reported now rather than mimicking a no-database deployment.
      setState("unavailable");
    } finally {
      clearTimeout(timeout);
    }
  }, [audience]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const recheck = useCallback(async () => {
    // At most one check every 20 s: a page that makes several calls at once sees several 401s.
    if (Date.now() - lastCheckRef.current < 20_000) return;
    lastCheckRef.current = Date.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const res = await fetch("/api/auth/me", { cache: "no-store", signal: controller.signal });
      if (!res.ok) return;
      const data = await res.json().catch(() => null);
      // Only a clear "nobody is signed in" from a healthy endpoint counts; a failed check changes nothing.
      if (data?.databaseConfigured && !data.user) setExpired(true);
    } catch {
      // Unreachable is not signed out.
    } finally {
      clearTimeout(timeout);
    }
  }, []);
  useEffect(() => {
    if (state !== "ready") return;
    const onExpired = () => void recheck();
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastCheckRef.current > 5 * 60_000) void recheck();
    };
    window.addEventListener(AUTH_EXPIRED_EVENT, onExpired);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(AUTH_EXPIRED_EVENT, onExpired);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [state, recheck]);

  /*
   * The account's accessibility choices, applied wherever the student signs in. "Reduce motion" is
   * set on <html>, where useReducedMotion and globals.css both read it — the same effect as the
   * operating-system setting, so a school computer does not undo what the student chose.
   */
  const reducedMotion = profile?.reducedMotion === true;
  useEffect(() => {
    const root = document.documentElement;
    if (reducedMotion) root.setAttribute("data-reduced-motion", "1");
    else root.removeAttribute("data-reduced-motion");
  }, [reducedMotion]);

  const openSettings = useCallback(() => setSettingsOpen(true), []);

  if (state === "loading") {
    /*
     * THE APP'S FIRST IMPRESSION, and it was one line of faint grey text.
     *
     * AuthGate wraps everything, so until /api/auth/me answers, this IS the product — no logo, no
     * motion, nothing to say the app is alive rather than broken. On a Cosmos cold start that can
     * last seconds, and it also had no timeout: a request that never returned left the entire app
     * on this screen forever, with no way out. The watchdog below degrades to the same
     * "unavailable" state the catch already uses, which renders the app rather than locking the
     * student out.
     */
    return (
      <main className="hud-canvas theme-glow grid min-h-screen place-items-center" role="status" aria-live="polite">
        <div className="flex flex-col items-center gap-5">
          <div className="relative grid h-16 w-16 place-items-center">
            {/* A ring that sweeps rather than a spinner glyph — the mark stays still and legible
                while the motion happens around it. */}
            <span
              aria-hidden
              className="absolute inset-0 rounded-full border-2 border-[var(--hud-line)] border-t-[var(--hud-cyan)]"
              style={{ animation: "aria-boot-spin 900ms linear infinite" }}
            />
            <AriaMark size={32} />
          </div>
          <p className="text-[0.82rem] font-medium text-[var(--hud-text-dim)]">Starting Aria…</p>
        </div>
      </main>
    );
  }
  // Signed out: the front door, a home page with sign-up in a dialog over it (WelcomePage.tsx); the teacher app has its own.
  if (state === "anon") return signedOut ? <>{signedOut(refresh)}</> : audience === "teacher" ? <TeacherWelcome onAuthenticated={refresh} /> : <WelcomePage onAuthenticated={refresh} />;
  if (state === "onboarding") {
    return (
      <OnboardingScreen
        email={user?.email ?? ""}
        profile={profile}
        // Already onboarded: only the screens it is missing, then straight in.
        profileOnly={Boolean(user?.onboarded)}
        needsPreferences={Boolean(user?.needsPreferences)}
        onDone={refresh}
      />
    );
  }

  return (
    <AuthContext.Provider value={{ user, profile, refresh, openSettings }}>
      {children}
      {/* Rendered over the app rather than instead of it: closing settings returns to exactly the
          state that was there, including a lecture still in progress. */}
      {settingsOpen && state === "ready" && (
        <SettingsScreen
          user={user}
          profile={profile}
          onClose={() => setSettingsOpen(false)}
          onSaved={refresh}
        />
      )}

      {/* Signed out while the page was open: sign in again here, and carry on from exactly where you were. */}
      {expired && state === "ready" && (
        <div className="fixed inset-0 z-[120] flex items-start justify-center overflow-y-auto bg-[var(--scrim)] px-4 backdrop-blur-sm">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Sign in again"
            className="relative my-10 w-full max-w-[26rem] rounded-[18px] border border-[var(--hud-line)] bg-[var(--hud-bg)] px-6 pb-8 pt-8 shadow-[var(--elev-2)] sm:px-8"
          >
            <AuthScreen
              embedded
              initialMode="login"
              note="You were signed out. Sign in again and Aria carries on from here — nothing you chose is lost."
              onAuthenticated={() => {
                setExpired(false);
                lastCheckRef.current = Date.now();
                void refresh();
              }}
            />
          </div>
        </div>
      )}

      {/* Says the quiet part. The app still works — this is a notice, not a gate — but "we cannot
          reach accounts right now" and "this build has no accounts" no longer look identical.
          Dismissible, because a student mid-lecture does not need it a second time. */}
      {state === "unavailable" && !noticeDismissed && (
        <div className="fixed bottom-4 left-1/2 z-[100] w-[min(92vw,30rem)] -translate-x-1/2 rounded-[var(--radius)] border border-[var(--hud-line)] bg-[var(--warn-dim)] px-4 py-3 shadow-[var(--elev-2)]">
          <div className="flex items-start gap-3">
            <p className="flex-1 text-[0.8rem] leading-relaxed text-[var(--hud-text)]">
              <span className="font-bold">Accounts are unavailable.</span>{" "}
              Signing in, settings and your saved learning profile can’t be reached — lessons still
              work, but progress won’t be saved.
            </p>
            <button
              type="button"
              onClick={() => setNoticeDismissed(true)}
              className="shrink-0 rounded-[var(--radius-sm)] px-2 py-0.5 text-[0.75rem] font-semibold text-[var(--hud-text-dim)] transition-colors hover:text-[var(--hud-text)]"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}
    </AuthContext.Provider>
  );
}

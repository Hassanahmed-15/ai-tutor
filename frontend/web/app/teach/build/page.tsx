"use client";

import { useState } from "react";
import { AuthGate } from "@/components/auth/AuthGate";
import { LearnPage } from "@/components/pages/LearnPage";
import { setPendingBrief } from "@/lib/pendingBrief";
import { takeTeachBuild } from "@/lib/teach/handoff";
import { forceVoice } from "@/lib/voiceChoice";

/**
 * /teach/build — a teacher's planned lesson built by the usual lesson builder (LearnPage: outline, then the build), on
 * the teacher app's own page: the student home page is no longer in the way (owner 2026-12-10: "teacher code separate,
 * so the student app keeps running as it is"). As soon as the build has started LearnPage opens the Lesson Studio
 * (its teacher build). Nothing handed over (a reload): back to /teach.
 */
function TeachBuild() {
  const [ready] = useState(() => {
    if (typeof window === "undefined") return false;
    const build = takeTeachBuild();
    if (!build) { window.location.replace("/teach"); return false; }
    if (build.voice) forceVoice(build.voice);
    setPendingBrief({ topic: build.planned.slots.topic ?? "", file: null, planned: build.planned, teacher: true });
    return true;
  });
  if (!ready) return null;
  return <LearnPage go={(p) => { if (p === "landing" || p === "complete") window.location.assign("/teach"); }} onExit={() => window.location.assign("/teach")} />;
}

export default function TeachBuildPage() {
  return <AuthGate audience="teacher"><TeachBuild /></AuthGate>;
}

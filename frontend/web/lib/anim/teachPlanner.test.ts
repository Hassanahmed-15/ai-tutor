import { test } from "node:test";
import assert from "node:assert/strict";
import { PLANNER_PERSONA, TEACHER_PLANNER_PERSONA, missingWordsFor, plannerSystemPrompt } from "../planner/agent";

/* Teacher mode's planning chat (owner 2026-12-10): a teacher planning for their class; the student prompt unchanged. */

const slots = { mode: "lesson" as const, request: "Photosynthesis" };

test("the student app's prompt is the student persona, never the teacher's", () => {
  const p = plannerSystemPrompt(slots, [], ["topic", "known"], {});
  assert.ok(p.startsWith(PLANNER_PERSONA));
  assert.ok(!p.includes(TEACHER_PLANNER_PERSONA.slice(0, 60)));
  assert.match(p, /THE STUDENT'S FIRST MESSAGE/);
  assert.match(missingWordsFor({}).known, /what they already know/);
});

test("Teacher mode's prompt talks about the teacher's class and never asks what the teacher knows", () => {
  const p = plannerSystemPrompt(slots, [], ["level", "known"], { audience: "teacher", teacherProfile: { displayName: "Ms Ayesha", subject: "Biology" } });
  assert.ok(p.startsWith(TEACHER_PLANNER_PERSONA));
  assert.match(p, /THE TEACHER'S FIRST MESSAGE/);
  assert.match(p, /the class's year, grade or exam\/syllabus/);
  assert.match(p, /what the class has already been taught/);
  assert.match(p, /Ms Ayesha/);
  assert.ok(!p.includes("THE STUDENT'S PROFILE"));
});

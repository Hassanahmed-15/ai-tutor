import type { Beat } from "./lessonContent";
import type { LectureMode, LectureSourceType } from "./db/cosmos";

/** A one-shot replay handoff from the landing-page history into the lesson player. */
export type PendingLecture = {
  lectureId: string;
  topic: string;
  sourceType: LectureSourceType;
  mode: LectureMode;
  beats: Beat[];
  /** A video lecture's source, so its chat knows the video on replay (lib/lectureArchive.ts). */
  sourceDocument?: unknown;
  /** Opened from a saved chat (lib/chats): the chat it carries on in, and the board to start from. */
  chatId?: string;
  startIndex?: number;
};

let pending: PendingLecture | null = null;

export function setPendingLecture(lecture: PendingLecture): void {
  pending = lecture;
}

export function takePendingLecture(): PendingLecture | null {
  const held = pending;
  pending = null;
  return held;
}

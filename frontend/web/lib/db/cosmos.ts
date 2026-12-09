import { CosmosClient, PluginOn, type Container, type CosmosClientOptions, type Plugin, type PluginConfig } from "@azure/cosmos";

/**
 * Cosmos DB data layer, replacing Postgres/Drizzle.
 *
 * WHY THE SHAPE CHANGED. Cosmos is a document store with no joins and no cross-container
 * transactions, so the relational schema does not carry over as-is. Two deliberate consequences:
 *
 *  1. The learner PROFILE is embedded in the user document rather than living in its own table.
 *     In Postgres a separate table was right — different change rates, and a session lookup should
 *     not read data it has no business touching. Here the opposite holds: a second container would
 *     mean a second round trip and a second RU charge on every profile read, with no join to make
 *     it cheap. One document, one read.
 *
 *  2. Sessions stay separate, because they have a genuinely different lifecycle: they expire, they
 *     are created and revoked constantly, and Cosmos can delete them automatically via TTL. Keeping
 *     them inside the user document would rewrite that document on every login.
 *
 * PARTITION KEYS. Users partition by `id`, sessions by `tokenHash` — in both cases the value every
 * lookup already has. A query that cannot name its partition fans out across all of them, which is
 * the single most common way a Cosmos bill and its latency both go wrong.
 */

/*
 * ONE SHARED 1,000 RU/s POOL, PAID FOR BY THE FREE TIER (2026-10-11). The old database `aria` gave
 * each of its 11 containers 400 RU/s of its own — 4,400 RU/s billed around the clock, about
 * $6.50 a day whether anyone used the app or not. `aria-shared` is created with 1,000 RU/s shared
 * by every container (the account's free-tier allowance), and containers created in it take no
 * throughput of their own. scripts/migrate-cosmos-shared.mjs copied the data across.
 * COSMOS_DATABASE overrides the name (the cut-over used it); the default is the shared database,
 * so nothing ever recreates the per-container one.
 */
const DATABASE_ID = process.env.COSMOS_DATABASE?.trim() || "aria-shared";
const SHARED_THROUGHPUT = 1000;
export const USERS_CONTAINER = "users";
export const SESSIONS_CONTAINER = "sessions";
export const LEADERBOARD_CONTAINER = "leaderboard";
export const THOUGHTS_CONTAINER = "thoughts";
export const LECTURES_CONTAINER = "lectures";
export const PROGRESSIVE_LECTURE_SESSIONS_CONTAINER = "progressive-lecture-sessions";
export const PROGRESSIVE_LECTURE_BEATS_CONTAINER = "progressive-lecture-beats";
export const LEARNER_PROFILES_CONTAINER = "learner-profiles";
export const VIEWER_DOCUMENTS_CONTAINER = "viewer-documents";
export const LECTURE_JOBS_CONTAINER = "lecture-jobs";
/** The shared concept graph (lib/knowledge): concepts and the links between them, no student data. */
export const KNOWLEDGE_GRAPH_CONTAINER = "knowledge-graph";
/** One row per paid AI call (lib/spend/record.ts), so every lecture's cost and the day's total can be read back. */
export const SPEND_EVENTS_CONTAINER = "spend-events";
/** What the web research found for a topic (lib/webResearch.ts), so the same topic is searched once for everyone. */
export const WEB_RESEARCH_CONTAINER = "web-research";

/** Per-account AI spend per day, for the accounts lib/spendTracking.ts tracks. */
export const DAILY_SPEND_CONTAINER = "daily-spend";
/** One reviewed lesson specification per curriculum lesson and course version (lib/curriculum/lessonSpec.ts). */
export const CURRICULUM_LESSONS_CONTAINER = "curriculum-lessons";

/** One tracked account's AI spend on one (Pakistan) day. */
export type DailySpendDoc = {
  /** `${userId}:${day}` */
  id: string;
  userId: string;
  email: string;
  /** YYYY-MM-DD in Pakistan time. */
  day: string;
  spentUsd: number;
  updatedAt: string;
};

/**
 * One board, so `board` is a constant rather than a real dimension.
 *
 * That is deliberate: it makes every read name its partition. A leaderboard query that cannot name
 * one fans out across all of them, which is the single most common way a Cosmos bill and its latency
 * both go wrong — and a leaderboard is read on every visit to the prompt page.
 */
export const ADHD_BOARD = "adhd";

/**
 * The one accessibility profile a learner is currently using.
 *
 * SINGLE VALUE, NOT A SET OF FLAGS. Each of these drives a genuinely different lesson: the blind
 * profile narrates every drawing and is keyboard-driven, ADHD watches attention and pauses,
 * dyslexia rewrites dense text into short spoken lines. Those are not layers that compose — a
 * lecture cannot be simultaneously audio-only and caption-first — so the model has to hold one at
 * a time, and letting someone tick several would promise a combination the player cannot deliver.
 *
 * It is switchable from settings precisely because it is one choice: someone with low vision AND
 * ADHD picks whichever matters more today, and changes it whenever that shifts.
 */
export type AccessibilityProfile =
  | "none"
  | "blind"
  | "low-vision"
  | "adhd"
  | "dyslexia"
  | "deaf";

export const ACCESSIBILITY_PROFILES: AccessibilityProfile[] = [
  "none",
  "blind",
  "low-vision",
  "adhd",
  "dyslexia",
  "deaf",
];

export type OAuthProviderId = "google" | "apple" | "microsoft";

/** One chosen or typed option (a subject, a level, a curriculum) — see lib/education.ts. */
export type LearnerOption = {
  id: string;
  label: string;
  custom?: boolean;
  /** Set when Aria learned it from the student's lessons rather than the student choosing it. */
  learned?: boolean;
};

export type LearnerBasics = {
  /** ISO 3166 alpha-2. */
  country: string | null;
  /** Where the country came from: detected by IP / browser language, or chosen by the student. */
  countrySource: "ip" | "language" | "user" | null;
  studyLevel: LearnerOption | null;
  subjects: LearnerOption[];
  /** Curricula, exams or study tracks. Stored from before 2026-10-15, no longer read: effectiveLearner derives it from the Study level. */
  curricula: LearnerOption[];
  /**
   * Per-subject study level where it differs from `studyLevel` (keyed by subject id). Set in
   * settings until 2026-10-15, and learned from lessons until then. No longer shown or read: Study
   * level is the one source (lib/learnerBasics.ts effectiveLearner). Kept so old data is not lost.
   */
  subjectLevels?: Record<string, LearnerOption>;
  /** Per-subject curricula/exams/tracks — stored from before 2026-10-15, no longer read. */
  subjectCurricula?: Record<string, LearnerOption[]>;
  /**
   * How they like to learn — the "How do you like to learn?" screen (lib/learningPreferences.ts),
   * turned into the Teaching Policy every lecture follows (lib/teachingPolicy.ts). Absent until the
   * screen is seen; it is shown once, and `completedAt` is set even when every question is skipped.
   */
  preferences?: import("../learningPreferences").LearningPreferences | null;
  /** When screen 1 was completed. */
  completedAt: string | null;
  updatedAt: string;
};

export type UserDoc = {
  id: string;
  email: string;
  /** Unique, lowercase. The public name; `displayName` is what Aria says out loud. */
  username: string;
  passwordHash: string;
  createdAt: string;
  onboardedAt: string | null;
  /**
   * Sign-in providers linked to this account (Google, Apple, Microsoft — lib/oauth.ts). An account
   * made through a provider has an empty `passwordHash`, so password sign-in simply never matches.
   */
  identities?: Array<{ provider: OAuthProviderId; subject: string; email: string | null; linkedAt: string }>;
  /** Embedded rather than a separate container — see the note above. */
  profile: {
    /** "teacher": the account opens the teacher app (/teach; Teacher mode, lib/teach). Absent: a student. */
    role?: "teacher";
    displayName: string | null;
    age: number | null;
    /**
     * The chosen profile. Null means onboarding has not run yet, which is NOT the same as "none":
     * "none" is someone who actively said they need no accommodation.
     */
    accessibility: AccessibilityProfile | null;
    /**
     * Independent preferences, kept as separate flags on purpose — unlike the profile above, these
     * genuinely do compose. Someone using the ADHD profile may also want captions and a slower
     * pace, and none of the three contradict each other.
     */
    reducedMotion: boolean | null;
    captions: boolean | null;
    slowerPace: boolean | null;
    simplerLanguage: boolean | null;
    /** Saved teaching depth ("adaptive" = decide per request). A request's own words override it. */
    teachingDepth?: "quick" | "balanced" | "deep" | "adaptive" | null;
    notes: string | null;
    /**
     * The learner profile's basics, set on onboarding screen 1 and editable in settings
     * (components/auth/OnboardingScreen.tsx). Absent on accounts made before it existed — those are
     * shown screen 1 once (see /api/auth/me `needsLearnerProfile`). The evolving half of the profile
     * (strong/weak areas, mastered, needs review…) is derived from the learner memory, not stored
     * here — see lib/learnerProfileView.ts.
     */
    learner?: LearnerBasics | null;
    updatedAt: string;
  } | null;
  /**
   * What this learner has been taught before, newest first.
   *
   * WHY ON THE USER DOCUMENT. It is small, bounded (see LEARNED_TOPIC_LIMIT), and only ever read as
   * "this learner's history" — the same access pattern as `profile`, so a separate container would
   * add a second round-trip and a second thing to keep consistent for no benefit.
   *
   * WHAT IT IS FOR. A second lesson on a related topic should not re-ask what the first one already
   * established. Storing the resolved depth and the concepts they demonstrated means the next
   * conversation can open from what is known rather than from nothing — the cross-session half of
   * the learner model.
   *
   * DELIBERATELY NOT THE WHOLE PROFILE. Diagnostics and misconceptions are about one topic at one
   * moment; carrying a months-old misconception forward would correct something the learner has
   * since fixed, which is worse than asking again.
   */
  learnedTopics?: {
    topic: string;
    /** The depth the lesson was eventually taught at, 1-5. */
    depth: number;
    /** Concepts they demonstrated during that lesson's planning conversation. */
    mastered: string[];
    objective: string;
    at: string;
  }[];
};

/** How many past topics to keep. Enough to recognise a returning learner, small enough that the
 *  user document stays a single cheap read. */
export const LEARNED_TOPIC_LIMIT = 20;

/**
 * One row per ADHD learner. `id` is the user id, so a session-end write is an upsert rather than a
 * read-modify-write, and a learner can never end up with two rows.
 *
 * Only ADHD learners are ever written here — the API enforces that server-side, because a check that
 * only exists in the client is not a check.
 */
/**
 * A thought a learner parked mid-lecture.
 *
 * Partitioned by `/userId` rather than by a single constant like the leaderboard: every read is
 * "this learner's thoughts", so the partition key and the query filter are the same thing, and one
 * learner's list can never cost a cross-partition fan-out over everyone else's.
 */
export type ThoughtDoc = {
  id: string;
  /** The partition key, and the only learner allowed to read or delete it. */
  userId: string;
  text: string;
  /** The lesson it interrupted, so the dashboard can say where it came from. */
  topic: string | null;
  createdAt: string;
};

export type LeaderboardDoc = {
  id: string;
  /** Always ADHD_BOARD. The partition key. */
  board: string;
  username: string;
  displayName: string | null;
  /** Accumulated across sessions. */
  xp: number;
  sessions: number;
  updatedAt: string;
};

export type SessionDoc = {
  id: string;
  tokenHash: string;
  userId: string;
  expiresAt: string;
  createdAt: string;
  revokedAt: string | null;
  /** Set when the session was revoked by ROTATION (lib/auth.ts rotateSession), not by a logout. */
  rotatedAt?: string;
  /** Cosmos deletes the document this many seconds after its last write. */
  ttl: number;
};

/**
 * The durable record of a background lecture build.
 *
 * WRITE-BEHIND, NOT THE SOURCE OF TRUTH. The live job still lives in the in-process map that
 * lib/lectureJobs.ts owns, because `setJobStage` is called from inside the generation pipeline
 * (fifteen-odd times per build, some of it inside a Promise.all fan-out) and `waitForJobRunnable`
 * polls every 150ms. Routing either through Cosmos would put a network round-trip back into the
 * path a whole session of latency work just took it out of.
 *
 * What this container is for is the ONE question the map cannot answer: what happened to a job that
 * is no longer in it. A build whose invocation was reaped, or whose replica restarted, simply
 * disappeared — and the status route reported the absence as "unknown", which the client showed as
 * "That lecture job expired". Nothing had expired; the work had been killed. Only the terminal and
 * near-terminal transitions are persisted (created, heartbeat, done, error), which is enough to
 * answer that question and cheap enough not to matter.
 *
 * `result` is deliberately NOT stored: a finished lecture is already durable in blob storage via
 * lectureArchive, and a beat package is far too large to belong in a job row.
 */
export type LectureJobDoc = {
  id: string;
  /** Partition key, and the ownership check the status route already performs. */
  userId: string;
  state: "running" | "paused" | "done" | "error" | "cancelled";
  stage: string;
  stageFraction: number;
  status: string;
  detail: string | null;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  /** Cosmos deletes the row this many seconds after its last write. */
  ttl: number;
};

export type LectureSourceType = "prompt" | "pdf" | "pptx" | "suprnotes" | "task-folder" | "youtube";
export type LectureMode = "standard" | "blind" | "low-vision" | "adhd" | "dyslexia" | "deaf";

export type LectureVideoDoc = {
  id: string;
  beatIds: string[];
  blobName: string;
  durationMs: number;
  bytes: number;
};

/**
 * Searchable ownership and lifecycle data for a replayable lecture.
 *
 * The full lesson deliberately does not live in Cosmos: generated boards can contain large data
 * URLs and component source, while Cosmos should stay a small, cheap index. `packageBlobName`
 * points at the private Blob object holding the complete replay payload. Every operation supplies
 * `userId` as the partition key, so one learner's history never becomes a cross-partition query.
 */
export type LectureDoc = {
  id: string;
  userId: string;
  topic: string;
  sourceType: LectureSourceType;
  /** The actual player/accessibility mode used when this lecture was generated. */
  mode: LectureMode;
  /** Confirmed teaching preferences used for this immutable lecture generation. */
  learnerProfile?: {
    expertise: "beginner" | "intermediate" | "advanced";
    depth: "concise" | "balanced" | "deep";
    goal: "school" | "exam" | "curiosity" | "practical" | "professional";
    codeExamples: boolean;
    preferredExamples: "visual" | "real-world" | "worked" | "mixed";
    rationale: string;
    confirmedAt: string;
  };
  packageBlobName: string;
  status: "processing-videos" | "ready" | "ready-with-errors" | "failed";
  beatCount: number;
  packageBytes: number;
  manimVideoCount: number;
  manimVideos: LectureVideoDoc[];
  createdAt: string;
  updatedAt: string;
  error: string | null;
};

/** A document opened in the standalone PDF/PPT viewer — not a lecture, just something to read. */
export type ViewerDocumentDoc = {
  id: string;
  userId: string;
  /** Original filename, shown in the UI — never used as a path segment. */
  name: string;
  /** What was uploaded. A PPT/PPTX is converted to PDF before storage; this records the source. */
  sourceKind: "pdf" | "pptx";
  blobName: string;
  pageCount: number;
  bytes: number;
  createdAt: string;
};

const globalForCosmos = globalThis as unknown as { ariaCosmos?: CosmosClient };

/*
 * A STALLED REQUEST IS TRIED AGAIN, NOT WAITED OUT. A Cosmos call normally takes tens of milliseconds,
 * but a dead socket (a laptop waking from sleep, a dropped connection) hangs until the SDK's 60 s
 * timeout — and the SDK retries a timed-out READ only, never a write. A new lecture waited the full
 * 60 s on one write and the student watched "Analyzing your material" (owner, 2026-10-21). Each
 * request now gives up after REQUEST_TIMEOUT_MS and is sent once more on a fresh connection.
 */
const REQUEST_TIMEOUT_MS = 10_000;

export const retryStalled: Plugin<unknown> = async (context, diagnosticNode, next) => {
  try {
    return await next(context);
  } catch (error) {
    if ((error as { code?: unknown }).code !== "TimeoutError") throw error;
    console.warn(`[cosmos] ${context.method} ${context.path} stalled ${REQUEST_TIMEOUT_MS / 1000}s — trying once more`);
    try {
      return await next(context);
    } catch (again) {
      // The first create did land, only its answer was lost: the document is there, as asked.
      if (context.operationType === "create" && (again as { code?: unknown }).code === 409 && typeof context.body === "string") {
        return { headers: {}, result: JSON.parse(context.body), code: 201 };
      }
      throw again;
    }
  }
};

function fromConnectionString(conn: string): { endpoint: string; key: string } {
  const parts = Object.fromEntries(conn.split(";").filter(Boolean).map((p) => [p.slice(0, p.indexOf("=")).trim(), p.slice(p.indexOf("=") + 1).trim()]));
  if (!parts.AccountEndpoint || !parts.AccountKey) throw new Error("COSMOS_CONNECTION_STRING needs AccountEndpoint and AccountKey.");
  return { endpoint: parts.AccountEndpoint, key: parts.AccountKey };
}

function client(): CosmosClient {
  const conn = process.env.COSMOS_CONNECTION_STRING;
  if (!conn) throw new Error("COSMOS_CONNECTION_STRING is not set.");
  // Cached across hot reloads: a new client per reload leaks sockets in dev and wastes
  // connections in production, where replicas share a modest budget.
  if (!globalForCosmos.ariaCosmos) {
    // `plugins` is read by the SDK (ClientContext) though its public options type leaves it out.
    const options: CosmosClientOptions & { plugins: PluginConfig[] } = {
      ...fromConnectionString(conn),
      connectionPolicy: { requestTimeout: REQUEST_TIMEOUT_MS },
      plugins: [{ on: PluginOn.request, plugin: retryStalled }],
    };
    globalForCosmos.ariaCosmos = new CosmosClient(options);
  }
  return globalForCosmos.ariaCosmos;
}

export function databaseConfigured(): boolean {
  return Boolean(process.env.COSMOS_CONNECTION_STRING);
}

export function users(): Container {
  return client().database(DATABASE_ID).container(USERS_CONTAINER);
}

export function leaderboard(): Container {
  return client().database(DATABASE_ID).container(LEADERBOARD_CONTAINER);
}

export function thoughts(): Container {
  return client().database(DATABASE_ID).container(THOUGHTS_CONTAINER);
}

export function sessionsContainer(): Container {
  return client().database(DATABASE_ID).container(SESSIONS_CONTAINER);
}

export function lectures(): Container {
  return client().database(DATABASE_ID).container(LECTURES_CONTAINER);
}

export function progressiveLectureSessions(): Container {
  return client().database(DATABASE_ID).container(PROGRESSIVE_LECTURE_SESSIONS_CONTAINER);
}

export function progressiveLectureBeats(): Container {
  return client().database(DATABASE_ID).container(PROGRESSIVE_LECTURE_BEATS_CONTAINER);
}

export function learnerProfiles(): Container {
  return client().database(DATABASE_ID).container(LEARNER_PROFILES_CONTAINER);
}

export function viewerDocuments(): Container {
  return client().database(DATABASE_ID).container(VIEWER_DOCUMENTS_CONTAINER);
}

/**
 * Paid AI calls, one row each. Partitioned by UTC day (the day's total is one partition) and kept
 * for 90 days. Created on first use by lib/spend/record.ts, in the shared-throughput database, so
 * it costs nothing extra.
 */
export async function spendEvents(): Promise<Container> {
  const { database } = await client().databases.createIfNotExists({ id: DATABASE_ID, throughput: SHARED_THROUGHPUT });
  const { container } = await database.containers.createIfNotExists({ id: SPEND_EVENTS_CONTAINER, partitionKey: { paths: ["/day"] }, defaultTtl: 90 * 24 * 3600 });
  return container;
}

/** Cached web research by topic key; on the shared pool, rows retire after 90 days so material stays fresh. */
export async function webResearch(): Promise<Container> {
  const { database } = await client().databases.createIfNotExists({ id: DATABASE_ID, throughput: SHARED_THROUGHPUT });
  const { container } = await database.containers.createIfNotExists({ id: WEB_RESEARCH_CONTAINER, partitionKey: { paths: ["/id"] }, defaultTtl: 90 * 24 * 3600 });
  return container;
}

/**
 * Curriculum lesson specs, keyed by course + version + lesson: written once, then every student who
 * opens that lesson gets the same spec (and its verification result) for free. Created on first
 * use in the shared-throughput database, so it costs nothing extra.
 */
export async function curriculumLessons(): Promise<Container> {
  const { database } = await client().databases.createIfNotExists({ id: DATABASE_ID, throughput: SHARED_THROUGHPUT });
  const { container } = await database.containers.createIfNotExists({ id: CURRICULUM_LESSONS_CONTAINER, partitionKey: { paths: ["/id"] } });
  return container;
}

/**
 * SAVED CHATS (lib/chats): one per lesson, partitioned by student so their list and every read name the partition.
 * Created on first use in the shared-throughput database, so it costs nothing extra.
 */
export const CHATS_CONTAINER = "chats";
let chatsReady: Promise<Container> | null = null;
export function chatsContainer(): Promise<Container> {
  chatsReady ??= (async () => {
    const { database } = await client().databases.createIfNotExists({ id: DATABASE_ID, throughput: SHARED_THROUGHPUT });
    const { container } = await database.containers.createIfNotExists({ id: CHATS_CONTAINER, partitionKey: { paths: ["/userId"] } });
    return container;
  })().catch((e) => { chatsReady = null; throw e; });
  return chatsReady;
}

/**
 * TEACHER MODE (lib/teach): "teach-lessons" holds each teacher's profile and lessons (partition /teacherId);
 * "teach-shares" holds each link and its students' views (partition /shareId), so a student's open and progress
 * are one-partition writes and the teacher's report one-partition read. Shared throughput, made on first use.
 */
const teachReady = new Map<string, Promise<Container>>();
export function teachContainer(which: "teach-lessons" | "teach-shares"): Promise<Container> {
  let ready = teachReady.get(which);
  if (!ready) {
    ready = (async () => {
      const { database } = await client().databases.createIfNotExists({ id: DATABASE_ID, throughput: SHARED_THROUGHPUT });
      const { container } = await database.containers.createIfNotExists({ id: which, partitionKey: { paths: [which === "teach-lessons" ? "/teacherId" : "/shareId"] } });
      return container;
    })().catch((e) => { teachReady.delete(which); throw e; });
    teachReady.set(which, ready);
  }
  return ready;
}

export function knowledgeGraph(): Container {
  return client().database(DATABASE_ID).container(KNOWLEDGE_GRAPH_CONTAINER);
}

export function lectureJobs(): Container {
  return client().database(DATABASE_ID).container(LECTURE_JOBS_CONTAINER);
}

/**
 * Create the database and containers if they do not exist.
 *
 * Called on first use rather than as a migration step, because Cosmos has no schema to migrate —
 * containers and their partition keys are the only structure, and creating them is idempotent.
 * Throughput is left unset so the containers inherit the account's shared free-tier RU/s.
 */
let ensured = false;
export async function ensureContainers(): Promise<void> {
  if (ensured) return;
  // Throughput is set on the DATABASE: the containers below share it (none sets its own).
  const { database } = await client().databases.createIfNotExists({ id: DATABASE_ID, throughput: SHARED_THROUGHPUT });
  await database.containers.createIfNotExists({
    id: USERS_CONTAINER,
    partitionKey: { paths: ["/id"] },
    // Email must be unique, and Cosmos enforces uniqueness only within a partition — so this
    // constraint alone is not sufficient. See findUserByEmail for how signup actually guards it.
    uniqueKeyPolicy: { uniqueKeys: [{ paths: ["/email"] }] },
  });
  await database.containers.createIfNotExists({
    id: SESSIONS_CONTAINER,
    partitionKey: { paths: ["/tokenHash"] },
    // TTL enabled so expired sessions delete themselves instead of accumulating forever.
    defaultTtl: -1,
  });
  await database.containers.createIfNotExists({
    id: LEADERBOARD_CONTAINER,
    // Partitioned by the board name, so reading the board is a single-partition query. See ADHD_BOARD.
    partitionKey: { paths: ["/board"] },
  });
  await database.containers.createIfNotExists({
    id: THOUGHTS_CONTAINER,
    // Partitioned by learner: a learner's list is one partition, and never a fan-out over everyone.
    partitionKey: { paths: ["/userId"] },
  });
  await database.containers.createIfNotExists({
    id: LECTURES_CONTAINER,
    // Every history lookup is scoped to the signed-in learner.
    partitionKey: { paths: ["/userId"] },
  });
  await database.containers.createIfNotExists({
    id: PROGRESSIVE_LECTURE_SESSIONS_CONTAINER,
    // Session reads are always authenticated-user scoped, just like lecture history.
    partitionKey: { paths: ["/userId"] },
  });
  await database.containers.createIfNotExists({
    id: PROGRESSIVE_LECTURE_BEATS_CONTAINER,
    // Workers and the player always read one lecture's ordered beat stream.
    partitionKey: { paths: ["/sessionId"] },
  });
  await database.containers.createIfNotExists({
    id: LEARNER_PROFILES_CONTAINER,
    // One reusable learning preference document per user.
    partitionKey: { paths: ["/userId"] },
  });
  await database.containers.createIfNotExists({
    id: VIEWER_DOCUMENTS_CONTAINER,
    // Same reasoning as LECTURES_CONTAINER: "this learner's documents" is the only query shape.
    partitionKey: { paths: ["/userId"] },
  });
  await database.containers.createIfNotExists({
    id: LECTURE_JOBS_CONTAINER,
    // The status route already scopes every lookup to the signed-in learner, so the ownership
    // check and the partition are the same thing.
    partitionKey: { paths: ["/userId"] },
    // Job rows are diagnostic breadcrumbs with a short useful life; TTL retires them the same way
    // it retires sessions, so nothing has to sweep them.
    defaultTtl: -1,
  });
  await database.containers.createIfNotExists({
    id: KNOWLEDGE_GRAPH_CONTAINER,
    // Concepts and links are read by id (a concept's key, a link's from|type|to), and the graph is
    // small enough that the few queries over it can fan out.
    partitionKey: { paths: ["/id"] },
  });
  ensured = true;
}

/**
 * Bring a document written before usernames and the single-profile model up to the current shape.
 *
 * Applied on read rather than as a bulk migration script: Cosmos has no schema to alter, accounts
 * are few, and a lazy upgrade cannot half-finish the way a batch job interrupted midway can.
 *
 * Two things need repairing, both of which otherwise surface as a confusing failure much later:
 *
 *  1. NO USERNAME. Derived from the email's local part, then scrubbed to the allowed alphabet —
 *     `a.b+c@x.com` would otherwise yield "a.b+c", which fails validation, so the first settings
 *     save a legacy user attempted would be rejected over a field they never filled in.
 *
 *  2. THE OLD PROFILE SHAPE (`vision`/`adhd`/`dyslexia`/`hearing`). Collapsed into the single
 *     `accessibility` value, preferring the more specific accommodation when several were ticked,
 *     because that is the one whose absence breaks the lesson hardest. The dead keys are dropped
 *     rather than left in place — carrying two sources of truth for the same question is how the
 *     wrong one eventually gets read.
 */
type LegacyProfile = {
  vision?: string | null;
  adhd?: boolean | null;
  dyslexia?: boolean | null;
  hearing?: boolean | null;
};

export function migrateUserDoc(raw: UserDoc): { doc: UserDoc; changed: boolean } {
  let changed = false;
  const doc = { ...raw };

  if (!doc.username) {
    const base = doc.email.split("@")[0].toLowerCase().replace(/[^a-z0-9_-]/g, "");
    // Pad a too-short result so it satisfies the 3-character minimum.
    doc.username = (base.length >= 3 ? base : `user-${base}`).slice(0, 24);
    changed = true;
  }

  const legacy = doc.profile as (typeof doc.profile & LegacyProfile) | null;
  if (legacy && ("vision" in legacy || "adhd" in legacy || "dyslexia" in legacy || "hearing" in legacy)) {
    const { vision, adhd, dyslexia, hearing, ...rest } = legacy;
    doc.profile = {
      ...rest,
      accessibility:
        rest.accessibility ??
        (vision === "blind"
          ? "blind"
          : vision === "low-vision"
            ? "low-vision"
            : hearing === true
              ? "deaf"
              : dyslexia === true
                ? "dyslexia"
                : adhd === true
                  ? "adhd"
                  : vision === "normal"
                    ? "none"
                    : null),
    };
    changed = true;
  }

  return { doc, changed };
}

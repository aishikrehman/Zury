// Types shared by apps/api, apps/worker and apps/web. They describe the data as the
// database (prisma/schema.prisma) and the legacy services hold it today; JSON text
// columns are described in their parsed form where the API sends them parsed.

// ── Events ──────────────────────────────────────────────────────────────────

export const EVENT_STATUSES = ['draft', 'published', 'upcoming', 'active', 'submission_closed', 'under_review', 'completed', 'archived', 'paused', 'cancelled'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

/** No review on these (src/routes/events.js CLOSED_POST), unless the person may delete anything. */
export const CLOSED_STATUSES: readonly EventStatus[] = ['completed', 'archived', 'cancelled'];

export const EVENT_TYPES = ['photo', 'writing', 'data', 'audio', 'editathon', 'workshop', 'training', 'photowalk', 'proofread', 'glam', 'digitization'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const PHOTO_TYPES: readonly EventType[] = ['photo', 'photowalk'];

export interface EventSummary {
  id: number;
  title: string;
  type: EventType;
  status: EventStatus;
  /** Its address: /events/<slug>, /<series>/<slug> or /<series>/<edition>/<slug>. */
  path: string | null;
  /** The address for links in this context (with the wiki code when one wiki is in view). */
  base: string;
  timezone: string;
  language: string;
  startDate: string | null;
  endDate: string | null;
  resultsPublishedAt: string | null;
}

// ── Rounds (photo events) ───────────────────────────────────────────────────

export type RoundMethod = 'yesno' | 'stars' | 'number' | 'rank';
export type RoundAdvance = 'accepted' | 'top' | 'score';

/** One round, as roundService.cleanRound() keeps it. */
export interface Round {
  name: string;
  method: RoundMethod;
  requiredReviews: number;
  scoreMin: number | null;
  scoreMax: number | null;
  advance: RoundAdvance;
  top: number;
  minScore: number;
  /** YYYY-MM-DD or empty. */
  due: string;
}

/** Per-round extras (roundService.meta()). */
export interface RoundMeta {
  note: string;
  paused: boolean;
  jurors: number[];
}

export interface RoundNow {
  n: number;
  total: number;
  now: Round | undefined;
  next: (Round & { n: number }) | null;
}

// ── Entries ─────────────────────────────────────────────────────────────────

export const SUBMISSION_STATUSES = ['pending', 'validated', 'invalid', 'under_review', 'approved', 'rejected', 'disqualified', 'withdrawn', 'appealed'] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

/** Entries still waiting for the jury (reviewService.REVIEWABLE). */
export const REVIEWABLE: readonly SubmissionStatus[] = ['pending', 'validated', 'under_review'];

export type EntryType = 'article' | 'file' | 'item' | 'property' | 'lexeme' | 'page';

export interface UserRef {
  id: number;
  username: string;
}

/** "Under consideration": one reviewer keeps the entry for a while (metadata.hold). */
export interface Hold {
  by: string;
  byId: number;
  at: string;
  until?: string;
  note?: string;
}

/** The parts of Submission.metadata the jury window shows. */
export interface EntryMeta {
  wordCount?: number;
  sizeBytes?: number;
  createdAt?: string;
  creator?: string;
  revId?: number;
  hold?: Hold;
  improvement?: { addedWords: number; ownShare: number; baseRevId: number };
  file?: {
    url?: string;
    thumbUrl?: string;
    width?: number;
    height?: number;
    megapixels?: number;
    mime?: string;
    description?: string;
    license?: string;
    taken?: string;
    duration?: number;
    camera?: { make?: string; model?: string; lens?: string; focal?: number; fNumber?: number; exposure?: string; iso?: number };
  };
  entity?: { id: string; label?: string; description?: string; properties?: string[] };
  [key: string]: unknown;
}

export interface Validation {
  errors?: string[];
  warnings?: string[];
}

export interface Submission {
  id: number;
  contestId: number;
  wiki: string;
  title: string;
  url: string;
  entryType: EntryType;
  kind: 'new' | 'improved';
  status: SubmissionStatus;
  wordCount: number | null;
  revId: number | null;
  submittedAt: string;
  award: string;
  /** Null in blind review. */
  participant: UserRef | null;
  submittedBy: UserRef | null;
  meta: EntryMeta;
  validation: Validation;
}

// ── Jury ────────────────────────────────────────────────────────────────────

export const REVIEW_METHODS = ['yesno', 'stars', 'number', 'marks'] as const;
export type ReviewMethod = (typeof REVIEW_METHODS)[number] | 'rank';

export const DECISION_RULES = ['majority', 'unanimous', 'any', 'veto', 'first', 'last', 'score'] as const;
export type DecisionRule = (typeof DECISION_RULES)[number];

export type Decision = 'accept' | 'reject';
export type Notify = 'auto' | 'bell' | 'onwiki' | 'none';

/** One mark of a "marks" scheme: a name and its values, each worth some points. */
export interface Mark {
  name: string;
  values: { label: string; points: number }[];
}

/** A juror's review of an entry (the Review table; marks parsed). */
export interface Review {
  id: number;
  jurorId: number;
  juror: string;
  decision: Decision;
  marks: Record<string, string>;
  points: number;
  comment: string;
  source: '' | 'fountain' | 'import';
  createdAt: string;
  updatedAt: string;
}

/** A question of the event's review checklist; a failing answer rejects the entry. */
export interface CheckQuestion {
  q: string;
  reject: 'yes' | 'no';
}

/** Why this person can't review this entry, or null. */
export type ReviewBlock = null | string | { text: string; name: string };

export interface ReviewSettings {
  method: ReviewMethod;
  scheme: Mark[];
  requiredReviews: number;
  scoreMin: number | null;
  scoreMax: number | null;
  passScore: number;
  checklist: CheckQuestion[];
  hold: { days: number; max: number };
  /** Hidden until results: participants are not told, so no notify choice. */
  hiddenEvent: boolean;
  blind: boolean;
  roundNow: RoundNow | null;
}

export interface Progress {
  waiting: number;
  decided: number;
  approved: number;
  rejected: number;
}

export interface QueueInfo {
  nextId: number | null;
  remaining: number;
  reviewedByMe: number;
  mode: 'waiting' | 'open' | 'mine';
  /** The queue in order (the first 300). */
  ids: number[];
  position: number;
}

export interface QueueRow {
  id: number;
  title: string;
  participant: string | null;
  thumb: string | null;
  lockedBy: string | null;
  heldBy: string | null;
}

/** GET /api/v2/events/:id/review/:entry? — everything the jury window needs. */
export interface ReviewWindow {
  event: EventSummary;
  me: UserRef;
  settings: ReviewSettings;
  queue: QueueInfo;
  rows: QueueRow[];
  progress: Progress;
  entry: Submission | null;
  /** This person's own review of the entry. */
  mine: Review | null;
  /** Other reviews, when they may be seen (not in a secret ballot before the decision). */
  others: Review[];
  blocked: ReviewBlock;
  lockedBy: { username: string; until: string } | null;
  /** The page as its wiki renders it (articles), or null. */
  preview: string | null;
  /** The classic window for the same entry, for what this view does not have yet. */
  classicUrl: string;
}

/** POST /api/v2/events/:id/review/:entry */
export interface ReviewInput {
  decision: Decision | '';
  marks?: Record<string, string>;
  score?: number | string;
  comment?: string;
  notify?: Notify;
  note?: string;
  checks?: Record<number, 'yes' | 'no'>;
}

export interface ReviewSaved {
  ok: true;
  status: SubmissionStatus;
  decided: boolean;
}

export interface ApiError {
  ok: false;
  message: string;
  needReason?: boolean;
}

// ── Background jobs ─────────────────────────────────────────────────────────

/** Queue names, under the key prefix ZURY_REDIS_PREFIX. */
export const QUEUES = { intake: 'commons-intake' } as const;

/**
 * Commons category intake. Ids only: the shared Toolforge Redis has no password,
 * so nothing personal or secret goes in a job.
 */
export interface IntakeJob {
  /** One event now, from its opening date (after its settings change); or null: every running photo event, from where each stopped. */
  contestId: number | null;
}

export interface IntakeProgress {
  stage: 'events' | 'category' | 'uploaders' | 'saving' | 'done';
  contestId: number | null;
  /** Events looked at / to look at. */
  events: { done: number; total: number };
  /** Files found in the category this run, and entries created from them. */
  files: number;
  created: number;
}

export interface IntakeResult {
  created: number;
  events: number;
}
export * as i18n from './i18n';
export * as display from './display';
export * as boot from './boot';

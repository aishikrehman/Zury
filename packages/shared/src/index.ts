

export const EVENT_STATUSES = ['draft', 'published', 'upcoming', 'active', 'submission_closed', 'under_review', 'completed', 'archived', 'paused', 'cancelled'] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const EVENT_TYPES = ['photo', 'writing', 'data', 'audio', 'editathon', 'workshop', 'training', 'photowalk', 'proofread', 'glam', 'digitization'] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const READY_REASONS = {
  file: ['Blurry or out of focus', 'Watermark or signature', 'Resolution too low', 'Copyright problem', 'Not the uploader’s own work', 'Heavily edited', 'Off topic', 'Uploaded before the event'],
  proofread: ['Not proofread properly', 'Header/footer not fixed', 'Formatting left', 'Copied text', 'Page not from the event’s book'],
  text: ['Too short', 'Not enough words', 'Created before the event', 'Machine translation', 'Not encyclopedic', 'No references', 'Copied text', 'Wrong namespace'],
} as const;
export const ALL_REASONS: readonly string[] = [...READY_REASONS.file, ...READY_REASONS.text, ...READY_REASONS.proofread];

export const PHOTO_TYPES: readonly EventType[] = ['photo', 'photowalk'];

export interface EventSummary {
  id: number;
  title: string;
  type: EventType;
  status: EventStatus;
  path: string | null;
  base: string;
  timezone: string;
  language: string;
  startDate: string | null;
  endDate: string | null;
  resultsPublishedAt: string | null;
}


export type RoundMethod = 'yesno' | 'stars' | 'number' | 'rank';
export type RoundAdvance = 'accepted' | 'top' | 'score';

export interface Round {
  name: string;
  method: RoundMethod;
  requiredReviews: number;
  scoreMin: number | null;
  scoreMax: number | null;
  advance: RoundAdvance;
  top: number;
  minScore: number;
  due: string;
}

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


export const SUBMISSION_STATUSES = ['pending', 'validated', 'invalid', 'under_review', 'approved', 'rejected', 'disqualified', 'withdrawn', 'appealed'] as const;
export type SubmissionStatus = (typeof SUBMISSION_STATUSES)[number];

export const REVIEWABLE: readonly SubmissionStatus[] = ['pending', 'validated', 'under_review'];

export type EntryType = 'article' | 'file' | 'item' | 'property' | 'lexeme' | 'page';

export interface UserRef {
  id: number;
  username: string;
}

export interface Hold {
  by: string;
  byId: number;
  at: string;
  until?: string;
  note?: string;
}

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
  participant: UserRef | null;
  submittedBy: UserRef | null;
  meta: EntryMeta;
  validation: Validation;
}


export const REVIEW_METHODS = ['yesno', 'stars', 'number', 'marks'] as const;
export type ReviewMethod = (typeof REVIEW_METHODS)[number] | 'rank';

export const DECISION_RULES = ['majority', 'unanimous', 'any', 'veto', 'first', 'last', 'score'] as const;
export type DecisionRule = (typeof DECISION_RULES)[number];

export type Decision = 'accept' | 'reject';
export type Notify = 'auto' | 'bell' | 'onwiki' | 'none';

export interface Mark {
  name: string;
  values: { label: string; points: number }[];
}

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

export interface CheckQuestion {
  q: string;
  reject: 'yes' | 'no';
}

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

export interface ReviewWindow {
  event: EventSummary;
  me: UserRef;
  settings: ReviewSettings;
  queue: QueueInfo;
  rows: QueueRow[];
  progress: Progress;
  entry: Submission | null;
  mine: Review | null;
  others: Review[];
  blocked: ReviewBlock;
  lockedBy: { username: string; until: string } | null;
  preview: string | null;
  classicUrl: string;
}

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


export const QUEUES = { intake: 'commons-intake' } as const;

export interface IntakeJob {
  contestId: number | null;
}

export interface IntakeProgress {
  stage: 'events' | 'category' | 'uploaders' | 'saving' | 'done';
  contestId: number | null;
  events: { done: number; total: number };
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

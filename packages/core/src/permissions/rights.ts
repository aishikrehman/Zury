// Verified rights older than this are ignored, so a desysop on-wiki stops
// counting here even if refreshes keep failing.
export const RIGHTS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

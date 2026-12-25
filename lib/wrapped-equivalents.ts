/**
 * Time-played equivalences for the 2026 Wrapped. Kept apart from the query
 * module so the client bundle only carries the arithmetic and the assumptions
 * stay visible next to the labels that explain them. Every count is complete
 * works that fit in the played time, rounded down with a stated duration.
 */
export const WRAPPED_TIME_EQUIVALENTS = {
  /** El Principito (Salamandra, 96 pages) at a relaxed 2 min per page. */
  principitoSeconds: 96 * 2 * 60,
  /** Shrek (2001), 90 minutes. */
  shrekSeconds: 90 * 60,
  /** Arcane, both seasons: 18 episodes, 12 h 38 min in total. */
  arcaneSeconds: (12 * 60 + 38) * 60,
  /** Thriller (Michael Jackson, 1982), 42 min 19 s. */
  thrillerSeconds: 42 * 60 + 19,
  daysInYear: 365,
} as const;

export type WrappedTimeEquivalents = {
  /** Complete reads of El Principito that fit in the played time. */
  principitoReads: number;
  /** Complete viewings of Shrek that fit in the played time. */
  shrekViewings: number;
  /** Complete runs of Arcane (both seasons) that fit in the played time. */
  arcaneRuns: number;
  /** Complete listens of Thriller that fit in the played time. */
  thrillerListens: number;
  /** Continuous days of play and average hours per calendar day in 2026. */
  days: number;
  hoursPerDay: number;
};

export function wrappedTimeEquivalents(durationSeconds: number): WrappedTimeEquivalents {
  const seconds = Number.isFinite(durationSeconds) ? Math.max(0, durationSeconds) : 0;
  const complete = (unitSeconds: number) => Math.floor(seconds / unitSeconds);
  return {
    principitoReads: complete(WRAPPED_TIME_EQUIVALENTS.principitoSeconds),
    shrekViewings: complete(WRAPPED_TIME_EQUIVALENTS.shrekSeconds),
    arcaneRuns: complete(WRAPPED_TIME_EQUIVALENTS.arcaneSeconds),
    thrillerListens: complete(WRAPPED_TIME_EQUIVALENTS.thrillerSeconds),
    days: seconds / 86_400,
    hoursPerDay: seconds / (WRAPPED_TIME_EQUIVALENTS.daysInYear * 3_600),
  };
}

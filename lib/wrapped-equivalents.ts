/**
 * Time-played equivalences for the 2026 Wrapped. Kept apart from the query
 * module so the client bundle only carries the arithmetic and the assumptions
 * stay visible next to the labels that explain them.
 */
export const WRAPPED_TIME_EQUIVALENTS = {
  /** A 300-page book at roughly 60 pages per hour. */
  bookSeconds: 5 * 60 * 60,
  movieSeconds: 2 * 60 * 60,
  /** A ten-episode season, around 48 minutes per episode. */
  seasonSeconds: 8 * 60 * 60,
  albumSeconds: 45 * 60,
  daysInYear: 365,
} as const;

export type WrappedTimeEquivalents = {
  /** Complete activities that fit in the time played. */
  books: number;
  movies: number;
  seasons: number;
  albums: number;
  /** Continuous days of play and average hours per calendar day in 2026. */
  days: number;
  hoursPerDay: number;
};

export function wrappedTimeEquivalents(durationSeconds: number): WrappedTimeEquivalents {
  const seconds = Number.isFinite(durationSeconds) ? Math.max(0, durationSeconds) : 0;
  const complete = (unitSeconds: number) => Math.floor(seconds / unitSeconds);
  return {
    books: complete(WRAPPED_TIME_EQUIVALENTS.bookSeconds),
    movies: complete(WRAPPED_TIME_EQUIVALENTS.movieSeconds),
    seasons: complete(WRAPPED_TIME_EQUIVALENTS.seasonSeconds),
    albums: complete(WRAPPED_TIME_EQUIVALENTS.albumSeconds),
    days: seconds / 86_400,
    hoursPerDay: seconds / (WRAPPED_TIME_EQUIVALENTS.daysInYear * 3_600),
  };
}

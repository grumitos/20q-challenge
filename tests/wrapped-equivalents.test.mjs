import assert from "node:assert/strict";
import test from "node:test";

import { WRAPPED_TIME_EQUIVALENTS, wrappedTimeEquivalents } from "../lib/wrapped-equivalents.ts";

test("turns the group's hours into complete books, movies, seasons and albums plus pace", () => {
  // The real 2026 total at the time this was written: 4,203,376 seconds.
  const equivalents = wrappedTimeEquivalents(4_203_376);
  assert.equal(equivalents.books, 233);
  assert.equal(equivalents.movies, 583);
  assert.equal(equivalents.seasons, 145);
  assert.equal(equivalents.albums, 1_556);
  assert.equal(equivalents.days.toFixed(1), "48.7");
  assert.equal(equivalents.hoursPerDay.toFixed(1), "3.2");
  // Every complete-activity count is conservative: it never claims more
  // items than the played time can actually fit.
  assert.ok(equivalents.books * WRAPPED_TIME_EQUIVALENTS.bookSeconds <= 4_203_376);
  assert.ok(equivalents.movies * WRAPPED_TIME_EQUIVALENTS.movieSeconds <= 4_203_376);
  assert.ok(equivalents.seasons * WRAPPED_TIME_EQUIVALENTS.seasonSeconds <= 4_203_376);
  assert.ok(equivalents.albums * WRAPPED_TIME_EQUIVALENTS.albumSeconds <= 4_203_376);
  assert.equal((equivalents.books + 1) * WRAPPED_TIME_EQUIVALENTS.bookSeconds > 4_203_376, true);
});

test("scales to a small player and never produces NaN or negatives", () => {
  const tiny = wrappedTimeEquivalents(20_404);
  assert.equal(tiny.books, 1);
  assert.equal(tiny.movies, 2);
  assert.equal(tiny.seasons, 0);
  assert.equal(tiny.albums, 7);
  assert.equal(tiny.days.toFixed(1), "0.2");
  assert.equal(tiny.hoursPerDay.toFixed(2), "0.02");

  for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.deepEqual(wrappedTimeEquivalents(invalid), {
      books: 0,
      movies: 0,
      seasons: 0,
      albums: 0,
      days: 0,
      hoursPerDay: 0,
    });
  }
});

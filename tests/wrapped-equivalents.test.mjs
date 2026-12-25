import assert from "node:assert/strict";
import test from "node:test";

import { WRAPPED_TIME_EQUIVALENTS, wrappedTimeEquivalents } from "../lib/wrapped-equivalents.ts";

test("counts complete reads, viewings, runs and listens that fit in the group's 2026 hours", () => {
  // The real 2026 total at the time this was written: 4,205,557 seconds.
  const total = 4_205_557;
  const equivalents = wrappedTimeEquivalents(total);
  assert.equal(equivalents.principitoReads, 365);
  assert.equal(equivalents.shrekViewings, 778);
  assert.equal(equivalents.arcaneRuns, 92);
  assert.equal(equivalents.thrillerListens, 1_656);
  assert.equal(equivalents.days.toFixed(1), "48.7");
  assert.equal(equivalents.hoursPerDay.toFixed(1), "3.2");
  // Every count is conservative: it never claims more complete works than the
  // played time can fit, and the next one no longer fits.
  const pairs = [
    [equivalents.principitoReads, WRAPPED_TIME_EQUIVALENTS.principitoSeconds],
    [equivalents.shrekViewings, WRAPPED_TIME_EQUIVALENTS.shrekSeconds],
    [equivalents.arcaneRuns, WRAPPED_TIME_EQUIVALENTS.arcaneSeconds],
    [equivalents.thrillerListens, WRAPPED_TIME_EQUIVALENTS.thrillerSeconds],
  ];
  for (const [count, unitSeconds] of pairs) {
    assert.ok(count * unitSeconds <= total);
    assert.ok((count + 1) * unitSeconds > total);
  }
});

test("uses real work lengths and a relaxed reading pace", () => {
  assert.equal(WRAPPED_TIME_EQUIVALENTS.principitoSeconds, 96 * 2 * 60);
  assert.equal(WRAPPED_TIME_EQUIVALENTS.shrekSeconds, 90 * 60);
  assert.equal(WRAPPED_TIME_EQUIVALENTS.arcaneSeconds, 758 * 60);
  assert.equal(WRAPPED_TIME_EQUIVALENTS.thrillerSeconds, 42 * 60 + 19);
  assert.equal(WRAPPED_TIME_EQUIVALENTS.daysInYear, 365);
});

test("scales down to the smallest player and never produces NaN or negatives", () => {
  const tiny = wrappedTimeEquivalents(20_404);
  assert.equal(tiny.principitoReads, 1);
  assert.equal(tiny.shrekViewings, 3);
  assert.equal(tiny.arcaneRuns, 0);
  assert.equal(tiny.thrillerListens, 8);
  assert.equal(tiny.days.toFixed(1), "0.2");
  assert.equal(tiny.hoursPerDay.toFixed(2), "0.02");

  for (const invalid of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.deepEqual(wrappedTimeEquivalents(invalid), {
      principitoReads: 0,
      shrekViewings: 0,
      arcaneRuns: 0,
      thrillerListens: 0,
      days: 0,
      hoursPerDay: 0,
    });
  }
});

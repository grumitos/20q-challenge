import assert from "node:assert/strict";
import test from "node:test";

import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { DUO_RECORD_QUERY, HABITUAL_DUO_QUERY, foldDuoRecords, pickHabitualDuos } from "../lib/habitual-duos.ts";

import { calculatePlaceDeltas } from "../lib/place-movement.ts";
import { rankDuoRecords, rankScore } from "../lib/leaderboard.ts";
import { RECENT_CHAMPION_LOOKBACK_MS, RECENT_CHAMPION_QUERY, foldRecentChampions } from "../lib/recent-champions.ts";
import {
  WRAPPED_2026_END_MS,
  WRAPPED_2026_START_MS,
  WRAPPED_PLAYER_BEST_GAME_QUERY,
  WRAPPED_PLAYER_CHAMPION_QUERY,
  WRAPPED_PLAYER_DUO_QUERY,
  WRAPPED_PLAYER_ROLE_QUERY,
  WRAPPED_PLAYER_STREAK_QUERY,
  WRAPPED_TIME_BUCKETS_QUERY,
  WRAPPED_TOTALS_QUERY,
  foldWrapped2026,
} from "../lib/wrapped-2026.ts";

const players = [
  { id: "inti", gameName: "INTI VIRAC0NCHA" },
  { id: "miqi", gameName: "miqi" },
];

function participants() {
  return JSON.stringify([
    { championId: "1", championName: "Annie", teamId: 100, gameName: "INTI VIRAC0NCHA", tagLine: "20CM", challengePlayerId: "inti" },
    { championId: "2", championName: "Olaf", teamId: 100, gameName: "miqi", tagLine: "8745", challengePlayerId: "miqi" },
  ]);
}

/** The real schema, so the query under test runs against the shipped tables. */
async function migratedDatabase() {
  const drizzleDir = new URL("../drizzle/", import.meta.url);
  const db = new DatabaseSync(":memory:");
  for (const name of (await readdir(drizzleDir)).filter((entry) => entry.endsWith(".sql")).sort()) {
    const sql = await readFile(new URL(name, drizzleDir), "utf8");
    for (const statement of sql.split("--> statement-breakpoint").map((entry) => entry.trim()).filter(Boolean)) {
      db.exec(statement);
    }
  }
  return db;
}

test("counts linked tracker sessions and deduplicates them with match history", async () => {
  // This used to exercise a JavaScript tally. The counting moved into the query
  // because shipping every roster blob to the Worker to parse cost 2.36 MiB and
  // ~37 ms per request against a 10 ms allowance, so the invariants moved with
  // it — and a test that keeps asserting on JavaScript would now protect
  // nothing. It runs the shipped statement against the real migrations.
  const db = await migratedDatabase();

  // The same game in both sources: indexed as a match after the backfill, and
  // still on record as the session the tracker watched live. It must count once.
  db.exec(`INSERT INTO ranked_matches (match_id, game_start_timestamp, duration_seconds, participants, recorded_at)
           VALUES ('LA2_SHARED', 2000, 1800, '${participants()}', 2000)`);
  db.exec(`INSERT INTO player_match_stats (player_id, match_id, game_start_timestamp, champion_id, champion_name, kills, deaths, assists, won, role)
           VALUES ('inti', 'LA2_SHARED', 2000, '1', 'Annie', 1, 2, 3, 1, 'MIDDLE')`);
  db.exec(`INSERT INTO tracked_game_sessions
             (player_id, platform_game_id, queue_id, baseline_observation_id, game_started_at,
              first_seen_at, last_seen_at, match_id, status, participants, updated_at)
           VALUES ('inti', 'SHARED', 420, 'inti:1', 2000, 2000, 2000, 'LA2_SHARED', 'linked',
                   '${participants().replace("Annie", "Ahri")}', 2000)`);
  // A later game only the tracker has seen: before the dedup fix the public duo
  // stayed at the old count, so this is the half that must still be counted.
  db.exec(`INSERT INTO tracked_game_sessions
             (player_id, platform_game_id, queue_id, baseline_observation_id, game_started_at,
              first_seen_at, last_seen_at, status, participants, updated_at)
           VALUES ('inti', '4242', 420, 'inti:2', 3000, 3000, 3000, 'active',
                   '${participants()}', 3000)`);

  const ids = JSON.stringify(players.map((player) => player.id));
  const rows = db.prepare(HABITUAL_DUO_QUERY).all(ids, ids, 400, ids);

  assert.deepEqual(pickHabitualDuos(rows, players).get("inti"), { playerId: "miqi", gameName: "miqi", games: 2 });
});

test("a reader's duo tally crosses the worker boundary as counts, not rosters", async () => {
  // The outage itself: 1,745 rows carrying 2.36 MiB of `participants` reached
  // the Worker on every request and were parsed there, roughly 37 ms against a
  // 10 ms CPU allowance, and it grew with the season until every request
  // answered 1102. What comes back must be one small row per pairing.
  const db = await migratedDatabase();
  for (let index = 0; index < 200; index += 1) {
    db.exec(`INSERT INTO ranked_matches (match_id, game_start_timestamp, duration_seconds, participants, recorded_at)
             VALUES ('LA2_${index}', ${1000 + index}, 1800, '${participants()}', ${1000 + index})`);
    db.exec(`INSERT INTO player_match_stats (player_id, match_id, game_start_timestamp, champion_id, champion_name, kills, deaths, assists, won, role)
             VALUES ('inti', 'LA2_${index}', ${1000 + index}, '1', 'Annie', 1, 2, 3, 1, 'MIDDLE')`);
  }

  const ids = JSON.stringify(players.map((player) => player.id));
  const rows = db.prepare(HABITUAL_DUO_QUERY).all(ids, ids, 400, ids);

  assert.equal(rows.length, 1, "two hundred games must collapse to one pairing row");
  assert.deepEqual({ ...rows[0] }, { player_id: "inti", peer_id: "miqi", games: 200 });
  assert.equal(
    Object.keys(rows[0]).some((column) => column === "participants"), false,
    "roster blobs must not cross the worker boundary",
  );
});

/** Two challenge members, on the teams given, in one game. */
function pairParticipants(teamOfMiqi = 100) {
  return JSON.stringify([
    { championId: "1", championName: "Annie", teamId: 100, gameName: "INTI VIRAC0NCHA", tagLine: "20CM", challengePlayerId: "inti" },
    { championId: "2", championName: "Olaf", teamId: teamOfMiqi, gameName: "miqi", tagLine: "8745", challengePlayerId: "miqi" },
  ]);
}

function insertRankedGame(db, matchId, at, teamOfMiqi, results) {
  db.exec(`INSERT INTO ranked_matches (match_id, game_start_timestamp, duration_seconds, participants, recorded_at)
           VALUES ('${matchId}', ${at}, 1800, '${pairParticipants(teamOfMiqi)}', ${at})`);
  for (const [playerId, won] of Object.entries(results)) {
    db.exec(`INSERT INTO player_match_stats (player_id, match_id, game_start_timestamp, champion_id, champion_name, kills, deaths, assists, won, role)
             VALUES ('${playerId}', '${matchId}', ${at}, '1', 'Annie', 1, 2, 3, ${won ? 1 : 0}, 'MIDDLE')`);
  }
}

test("counts a duo's record only from the games they actually played together", async () => {
  const db = await migratedDatabase();
  const ids = JSON.stringify(players.map((player) => player.id));

  // Two on the same side, one won and one lost; then a game the draw put them
  // on opposite sides of, which is a shared game and never a shared result.
  insertRankedGame(db, "LA2_WIN", 1000, 100, { inti: true, miqi: true });
  insertRankedGame(db, "LA2_LOSS", 2000, 100, { inti: false, miqi: false });
  insertRankedGame(db, "LA2_ENEMIES", 3000, 200, { inti: true, miqi: false });

  const rows = db.prepare(DUO_RECORD_QUERY).all(ids, 400, ids);
  const folded = foldDuoRecords(rows);

  assert.equal(folded.length, 1, "one unordered pair, not one row per side");
  assert.deepEqual(folded[0], { playerIds: ["inti", "miqi"], games: 2, wins: 1 });
});

test("keeps a pair readable while one of its members is still being backfilled", async () => {
  const db = await migratedDatabase();
  const ids = JSON.stringify(players.map((player) => player.id));

  // Only one side has its per-match rows yet, so only one direction reports.
  // The pair still has to appear, on the sample that does exist — enough games
  // to clear the minimum, so this tests the fold and not the threshold.
  const played = 12;
  for (let index = 0; index < played; index += 1) {
    insertRankedGame(db, `LA2_${index}`, 1000 + index, 100, { inti: index % 4 !== 0 });
  }

  const ranked = rankDuoRecords(foldDuoRecords(db.prepare(DUO_RECORD_QUERY).all(ids, 400, ids)));

  assert.equal(ranked.length, 1);
  assert.deepEqual({ games: ranked[0].games, wins: ranked[0].wins }, { games: 12, wins: 9 });
});

test("leaves a live tracker session out of a duo's record", async () => {
  // A game in progress has no outcome to fold in, so the record query reads the
  // immutable history only. Counting it would move the win rate on a result
  // nobody knows yet.
  const db = await migratedDatabase();
  const ids = JSON.stringify(players.map((player) => player.id));

  db.exec(`INSERT INTO tracked_game_sessions
             (player_id, platform_game_id, queue_id, baseline_observation_id, game_started_at,
              first_seen_at, last_seen_at, status, participants, updated_at)
           VALUES ('inti', '4242', 420, 'inti:1', 3000, 3000, 3000, 'active',
                   '${pairParticipants()}', 3000)`);

  assert.deepEqual(db.prepare(DUO_RECORD_QUERY).all(ids, 400, ids), []);
});

test("reads each champion's last month from the indexed games, one row per champion", async () => {
  // The podium's bars draw this over the season: it must count only the window,
  // count wins as wins, and come back as one small row per player and champion.
  const db = await migratedDatabase();
  const ids = JSON.stringify(players.map((player) => player.id));
  const day = 24 * 60 * 60 * 1_000;
  const now = 100 * day;
  const insert = (playerId, matchId, at, champion, won) => db.exec(
    `INSERT INTO player_match_stats (player_id, match_id, game_start_timestamp, champion_id, champion_name, kills, deaths, assists, won, role)
     VALUES ('${playerId}', '${matchId}', ${at}, '${champion}', '${champion}', 1, 2, 3, ${won ? 1 : 0}, 'MIDDLE')`,
  );
  // Two Ahri games and a Lux game inside the month, and an Ahri game before it.
  insert("inti", "LA2_1", now - 2 * day, "Ahri", true);
  insert("inti", "LA2_2", now - 3 * day, "Ahri", false);
  insert("inti", "LA2_3", now - 4 * day, "Lux", true);
  insert("inti", "LA2_OLD", now - RECENT_CHAMPION_LOOKBACK_MS - 1, "Ahri", true);
  insert("miqi", "LA2_4", now - day, "MonkeyKing", false);

  const rows = db.prepare(RECENT_CHAMPION_QUERY).all(ids, now - RECENT_CHAMPION_LOOKBACK_MS);
  const recent = foldRecentChampions(rows);

  assert.equal(rows.length, 3, "one row per player and champion");
  assert.deepEqual(recent.get("inti"), { Ahri: { games: 2, wins: 1 }, Lux: { games: 1, wins: 1 } });
  assert.deepEqual(recent.get("miqi"), { MonkeyKing: { games: 1, wins: 0 } });
});

test("calculates movement from the ranked current order", () => {
  const previous = [
    { player_id: "falling", tier: "GOLD", division: "II", league_points: 90 },
    { player_id: "rising", tier: "GOLD", division: "II", league_points: 10 },
    { player_id: "steady", tier: "GOLD", division: "IV", league_points: 90 },
  ];
  // The cache can arrive in a different order than the sorted leaderboard.
  const current = [
    { id: "falling", tier: "GOLD", division: "IV", leaguePoints: 10 },
    { id: "rising", tier: "GOLD", division: "II", leaguePoints: 30 },
    { id: "steady", tier: "GOLD", division: "IV", leaguePoints: 90 },
  ];

  const deltas = calculatePlaceDeltas(current, previous, rankScore);

  assert.equal(deltas.get("falling"), -2);
  assert.equal(deltas.get("rising"), 1);
});

test("ignores newly added players when measuring movement", () => {
  const previous = [
    { player_id: "a", tier: "GOLD", division: "II", league_points: 90 },
    { player_id: "b", tier: "GOLD", division: "III", league_points: 10 },
  ];
  const current = [
    { id: "newcomer", tier: "CHALLENGER", division: "", leaguePoints: 500 },
    { id: "a", tier: "GOLD", division: "II", leaguePoints: 90 },
    { id: "b", tier: "GOLD", division: "III", leaguePoints: 10 },
  ];

  const deltas = calculatePlaceDeltas(current, previous, rankScore);

  assert.equal(deltas.has("newcomer"), false);
  assert.equal(deltas.get("a"), 0);
  assert.equal(deltas.get("b"), 0);
});

test("breaks tied scores by player id so reversed inputs yield the same movement", () => {
  const previous = [
    { player_id: "b", tier: "UNRANKED", division: "", league_points: 0 },
    { player_id: "a", tier: "UNRANKED", division: "", league_points: 0 },
  ];
  const current = [
    { id: "a", tier: "UNRANKED", division: "", leaguePoints: 0 },
    { id: "b", tier: "UNRANKED", division: "", leaguePoints: 0 },
  ];

  const forward = calculatePlaceDeltas(current, previous, rankScore);
  const reversed = calculatePlaceDeltas([...current].reverse(), [...previous].reverse(), rankScore);

  assert.deepEqual(Object.fromEntries(forward), { a: 0, b: 0 });
  assert.deepEqual(Object.fromEntries(reversed), { a: 0, b: 0 });
});


test("folds the 2026 wrapped from the year-bounded SQL queries", async () => {
  const db = await migratedDatabase();
  const insertMatch = (matchId, at, duration, stats) => {
    db.exec(`INSERT INTO ranked_matches (match_id, game_start_timestamp, duration_seconds, participants, recorded_at)
             VALUES ('${matchId}', ${at}, ${duration}, '[]', ${at})`);
    for (const [playerId, champion, role, kills, deaths, assists, won] of stats) {
      db.exec(`INSERT INTO player_match_stats (player_id, match_id, game_start_timestamp, champion_id, champion_name, kills, deaths, assists, won, role)
               VALUES ('${playerId}', '${matchId}', ${at}, '${champion}', '${champion}', ${kills}, ${deaths}, ${assists}, ${won ? 1 : 0}, '${role}')`);
    }
  };

  // Neither the last second of 2025 nor the first of 2027 belongs to the year.
  insertMatch("OLD", WRAPPED_2026_START_MS - 1, 9_999, [["inti", "Ahri", "MIDDLE", 9, 0, 9, true]]);
  insertMatch("NEW", WRAPPED_2026_END_MS, 9_999, [["inti", "Ahri", "MIDDLE", 9, 0, 9, true]]);

  const limaAt = (month, day, hour, minute = 0) => Date.UTC(2026, month - 1, day, hour + 5, minute);
  insertMatch("M1", limaAt(1, 1, 0), 1_800, [
    ["inti", "Ahri", "MIDDLE", 5, 2, 7, true],
    ["miqi", "Jinx", "BOTTOM", 2, 3, 4, false],
  ]);
  insertMatch("M2", limaAt(8, 3, 22), 3_600, [
    ["inti", "Ahri", "MIDDLE", 3, 1, 5, true],
    ["miqi", "Jinx", "BOTTOM", 4, 2, 6, true],
  ]);
  insertMatch("M3", limaAt(8, 3, 22, 10), 1_200, [["inti", "Ahri", "MIDDLE", 1, 0, 2, true]]);
  insertMatch("M4", limaAt(8, 3, 22, 20), 900, [["inti", "Ahri", "MIDDLE", 2, 2, 3, false]]);
  insertMatch("M5", limaAt(8, 3, 22, 30), 900, [["inti", "Ahri", "MIDDLE", 0, 3, 1, false]]);
  insertMatch("M6", limaAt(8, 4, 21), 900, [["inti", "Maokai", "TOP", 1, 1, 4, true]]);
  insertMatch("M7", limaAt(8, 4, 21, 10), 900, [["inti", "Maokai", "TOP", 2, 0, 5, true]]);
  insertMatch("M8", limaAt(8, 4, 21, 20), 900, [["inti", "Maokai", "TOP", 0, 1, 3, true]]);

  const totals = db.prepare(WRAPPED_TOTALS_QUERY).get(
    WRAPPED_2026_START_MS, WRAPPED_2026_END_MS, WRAPPED_2026_START_MS, WRAPPED_2026_END_MS,
  );
  const buckets = db.prepare(WRAPPED_TIME_BUCKETS_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const roles = db.prepare(WRAPPED_PLAYER_ROLE_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const champions = db.prepare(WRAPPED_PLAYER_CHAMPION_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const streaks = db.prepare(WRAPPED_PLAYER_STREAK_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const bestGames = db.prepare(WRAPPED_PLAYER_BEST_GAME_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);

  assert.deepEqual({ ...totals }, {
    games: 8,
    duration_seconds: 11_100,
    longest_duration_seconds: 3_600,
    longest_match_id: "M2",
    kills: 20,
    deaths: 15,
    assists: 40,
  });

  const wrapped = foldWrapped2026({ totals, buckets, roles, champions, streaks, bestGames, duos: [] });
  assert.equal(wrapped.year, 2026);
  assert.deepEqual(wrapped.time, {
    peakMonth: { month: 8, games: 7 },
    peakWeekday: { weekday: 1, games: 4 },
    peakHour: { hour: 22, games: 4 },
  });
  assert.deepEqual(wrapped.topChampions.map((champion) => champion.id), ["Ahri", "Maokai", "Jinx"]);
  assert.deepEqual(wrapped.players.map((player) => player.playerId), ["inti", "miqi"]);

  const inti = wrapped.players[0];
  assert.equal(inti.durationSeconds, 11_100);
  assert.equal(inti.games, 8);
  assert.equal(inti.wins, 6);
  assert.equal(inti.mostPlayed.id, "Ahri");
  // Three flawless Maokai games do not outrank five Ahri games in the year list.
  assert.equal(inti.best.id, "Ahri");
  assert.equal(inti.best.games, 5);
  // Only one champion clears five games, so it is already the best, not also the worst.
  assert.equal(inti.worst, null);
  assert.equal(inti.championPool, 2);
  assert.equal(inti.bestKills, 5);
  assert.deepEqual(inti.bestGame, {
    matchId: "M1",
    championId: "Ahri",
    championName: "Ahri",
    kills: 5,
    deaths: 2,
    assists: 7,
    won: true,
  });
  assert.equal(wrapped.totals.longestMatchId, "M2");
  assert.equal(inti.tenKillGames, 0);
  assert.equal(inti.cleanGames, 2);
  assert.equal(inti.bestWinStreak, 3);
  assert.equal(inti.duo, null);
  assert.equal(inti.roles.MIDDLE, 5);
  assert.equal(inti.roles.TOP, 3);

  const miqi = wrapped.players[1];
  assert.equal(miqi.games, 2);
  assert.equal(miqi.mostPlayed.id, "Jinx");
  assert.equal(miqi.best, null);
  assert.equal(miqi.worst, null);
  assert.equal(miqi.championPool, 1);
  assert.equal(miqi.bestKills, 4);
  assert.equal(miqi.bestGame?.matchId, "M2");
  assert.equal(miqi.bestGame?.championId, "Jinx");
  assert.equal(miqi.bestWinStreak, 1);
});

test("folds each player's worst champion and highlights from the 2026 rows", async () => {
  const db = await migratedDatabase();
  const insertMatch = (matchId, at, champion, kills, deaths, assists, won) => {
    db.exec(`INSERT INTO ranked_matches (match_id, game_start_timestamp, duration_seconds, participants, recorded_at)
             VALUES ('${matchId}', ${at}, 1800, '[]', ${at})`);
    db.exec(`INSERT INTO player_match_stats (player_id, match_id, game_start_timestamp, champion_id, champion_name, kills, deaths, assists, won, role)
             VALUES ('inti', '${matchId}', ${at}, '${champion}', '${champion}', ${kills}, ${deaths}, ${assists}, ${won ? 1 : 0}, 'MIDDLE')`);
  };
  // Five wins on Ahri, then six losses on Zed (one before five straight defeats
  // with ten kills each): Zed is most played and the worst, Ahri the best, streak 5.
  for (let index = 0; index < 5; index += 1) {
    insertMatch(`WIN_${index}`, WRAPPED_2026_START_MS + index * 1_000, "Ahri", 2, 1, 4, true);
    insertMatch(`LOSS_${index}`, WRAPPED_2026_START_MS + 100_000 + index * 1_000, "Zed", 10, 0, 2, false);
  }
  // A loss between the two runs keeps the early wins from joining the others.
  insertMatch("BREAK", WRAPPED_2026_START_MS + 50_000, "Zed", 0, 1, 0, false);

  const totals = db.prepare(WRAPPED_TOTALS_QUERY).get(
    WRAPPED_2026_START_MS, WRAPPED_2026_END_MS, WRAPPED_2026_START_MS, WRAPPED_2026_END_MS,
  );
  const buckets = db.prepare(WRAPPED_TIME_BUCKETS_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const roles = db.prepare(WRAPPED_PLAYER_ROLE_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const champions = db.prepare(WRAPPED_PLAYER_CHAMPION_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const streaks = db.prepare(WRAPPED_PLAYER_STREAK_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const bestGames = db.prepare(WRAPPED_PLAYER_BEST_GAME_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const wrapped = foldWrapped2026({ totals, buckets, roles, champions, streaks, bestGames, duos: [] });
  const inti = wrapped.players[0];

  assert.equal(inti.games, 11);
  assert.equal(inti.mostPlayed.id, "Zed");
  assert.equal(inti.best.id, "Ahri");
  assert.equal(inti.worst.id, "Zed");
  assert.equal(inti.worst.games, 6);
  assert.equal(inti.worst.wins, 0);
  assert.equal(inti.bestKills, 10);
  // Equal kills and deaths: the most recent of the ten-kill losses is the one.
  assert.equal(inti.bestGame?.matchId, "LOSS_4");
  assert.equal(inti.bestGame?.won, false);
  assert.equal(inti.tenKillGames, 5);
  assert.equal(inti.bestWinStreak, 5);
  assert.equal(inti.championPool, 2);
});

test("picks each player's best game by kills, deaths, result and recency inside 2026", async () => {
  const db = await migratedDatabase();
  const insert = (matchId, at, champion, kills, deaths, assists, won) => {
    db.exec(`INSERT INTO player_match_stats (player_id, match_id, game_start_timestamp, champion_id, champion_name, kills, deaths, assists, won, role)
             VALUES ('inti', '${matchId}', ${at}, '${champion}', '${champion}', ${kills}, ${deaths}, ${assists}, ${won ? 1 : 0}, 'MIDDLE')`);
  };
  // Equal kills: fewer deaths wins, then a win over a loss, then the newer game.
  insert("A", WRAPPED_2026_START_MS + 1_000, "Ahri", 12, 3, 4, true);
  insert("B", WRAPPED_2026_START_MS + 2_000, "Ahri", 12, 1, 4, false);
  insert("C", WRAPPED_2026_START_MS + 3_000, "Ahri", 12, 1, 4, true);
  insert("D", WRAPPED_2026_START_MS + 4_000, "Zed", 12, 1, 4, true);
  // More kills outside the year never count.
  insert("OLD", WRAPPED_2026_START_MS - 1_000, "Ahri", 40, 0, 0, true);
  insert("NEW", WRAPPED_2026_END_MS, "Ahri", 40, 0, 0, true);

  const rows = db.prepare(WRAPPED_PLAYER_BEST_GAME_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].match_id, "D");
  assert.equal(rows[0].champion_id, "Zed");
});

test("folds a champion whose name arrives split across rows into the year's totals once", () => {
  const wrapped = foldWrapped2026({
    totals: { games: 3, duration_seconds: 3600, longest_duration_seconds: 1800, longest_match_id: null, kills: 9, deaths: 3, assists: 12 },
    buckets: [],
    roles: [],
    champions: [
      { player_id: "inti", champion_id: "Ahri", champion_name: "Ahri", games: 2, wins: 1 },
      { player_id: "inti", champion_id: "Ahri", champion_name: "Ahri (variante)", games: 1, wins: 1 },
    ],
    streaks: [],
    bestGames: [],
    duos: [
      { player_id: "inti", peer_id: "zed", games: 5, wins: 2 },
      { player_id: "inti", peer_id: "rvn", games: 5, wins: 3 },
      { player_id: "inti", peer_id: "miqi", games: 5, wins: 3 },
      { player_id: "inti", peer_id: "inti", games: 99, wins: 99 },
    ],
  });
  assert.equal(wrapped.players.length, 1);
  assert.equal(wrapped.players[0].mostPlayed?.id, "Ahri");
  assert.equal(wrapped.players[0].mostPlayed?.games, 3);
  assert.equal(wrapped.players[0].mostPlayed?.wins, 2);
  // Most games first, then shared wins, then the alphabetically first peer;
  // a row naming the player themself is never a duo.
  assert.deepEqual(wrapped.players[0].duo, { playerId: "miqi", games: 5, wins: 3 });
  assert.equal(wrapped.topChampions.length, 1);
  assert.equal(wrapped.topChampions[0].id, "Ahri");
  assert.equal(wrapped.topChampions[0].games, 3);
  assert.equal(wrapped.topChampions[0].wins, 2);
});

test("tallies same-team 2026 duos inside the window with their shared wins", async () => {
  const db = await migratedDatabase();
  const roster = (intiTeam, miqiTeam, rvnTeam) => JSON.stringify([
    { championId: "1", championName: "Annie", teamId: intiTeam, gameName: "INTI", tagLine: "20CM", challengePlayerId: "inti" },
    { championId: "2", championName: "Olaf", teamId: miqiTeam, gameName: "miqi", tagLine: "8745", challengePlayerId: "miqi" },
    { championId: "3", championName: "Ahri", teamId: rvnTeam, gameName: "RVN", tagLine: "2105", challengePlayerId: "rvn" },
    { championId: "4", championName: "Zed", teamId: 200, gameName: "Rival", tagLine: "LAS", challengePlayerId: null },
  ]);
  const insert = (matchId, at, intiWon, intiTeam, miqiTeam, rvnTeam) => {
    db.exec(`INSERT INTO ranked_matches (match_id, game_start_timestamp, duration_seconds, participants, recorded_at)
             VALUES ('${matchId}', ${at}, 1800, '${roster(intiTeam, miqiTeam, rvnTeam)}', ${at})`);
    const results = { inti: intiWon, miqi: miqiTeam === intiTeam ? intiWon : !intiWon, rvn: rvnTeam === intiTeam ? intiWon : !intiWon };
    for (const [playerId, champion, won] of [["inti", "Ahri", results.inti], ["miqi", "Jinx", results.miqi], ["rvn", "Zed", results.rvn]]) {
      db.exec(`INSERT INTO player_match_stats (player_id, match_id, game_start_timestamp, champion_id, champion_name, kills, deaths, assists, won, role)
               VALUES ('${playerId}', '${matchId}', ${at}, '${champion}', '${champion}', 1, 1, 1, ${won ? 1 : 0}, 'MIDDLE')`);
    }
  };
  const at = (offset) => WRAPPED_2026_START_MS + 10_000 + offset;
  // Four same-team games with miqi (three wins) and two with rvn (both wins).
  insert("D1", at(1_000), true, 100, 100, 200);
  insert("D2", at(2_000), true, 200, 200, 100);
  insert("D3", at(3_000), true, 100, 100, 200);
  insert("D4", at(4_000), false, 100, 100, 200);
  insert("D5", at(5_000), true, 100, 200, 100);
  insert("D6", at(6_000), true, 200, 100, 200);
  // Games either side of the calendar year never inflate the tally.
  insert("OLD", WRAPPED_2026_START_MS - 1, true, 100, 200, 100);
  insert("NEW", WRAPPED_2026_END_MS, true, 100, 200, 100);

  const rows = db.prepare(WRAPPED_PLAYER_DUO_QUERY).all(WRAPPED_2026_START_MS, WRAPPED_2026_END_MS);
  const forInti = rows.filter((row) => row.player_id === "inti");
  assert.deepEqual(forInti.map((row) => ({ peer: row.peer_id, games: row.games, wins: row.wins })), [
    { peer: "miqi", games: 4, wins: 3 },
    { peer: "rvn", games: 2, wins: 2 },
  ]);
  assert.deepEqual(rows.filter((row) => row.player_id === "rvn" && row.peer_id === "miqi"), []);

  const wrapped = foldWrapped2026({
    totals: { games: 3, duration_seconds: 3600, longest_duration_seconds: 1800, longest_match_id: null, kills: 9, deaths: 3, assists: 12 },
    buckets: [],
    roles: [{ player_id: "inti", role: "MIDDLE", games: 6, wins: 4, kills: 6, deaths: 6, assists: 6, duration_seconds: 10_800, best_kills: 1, ten_kill_games: 0, clean_games: 0 }],
    champions: [],
    streaks: [],
    bestGames: [],
    duos: rows,
  });
  assert.deepEqual(wrapped.players[0].duo, { playerId: "miqi", games: 4, wins: 3 });
});

test("bounds every enrichment query so a reader's cost cannot grow with history", async () => {
  // Each of these runs on every request to /api/leaderboard. One of them used to
  // select every row for the roster — 1,214 and climbing — sort them, ship them
  // across and then keep five per player; another grouped the whole season
  // before taking its window. Both had the endpoint answering 503, and both grew
  // worse every five minutes as the backfill ran. Nothing here may be unbounded.
  const source = (await readFile(new URL("../db/player-enrichment.ts", import.meta.url), "utf8"))
    .replace(/\r\n/g, "\n");

  // The duo statement moved to lib/habitual-duos.ts so the tests could run it
  // against a real SQLite. It is still one of the reader's four queries, so it
  // is still bound by this, wherever it lives.
  const duo = (await readFile(new URL("../lib/habitual-duos.ts", import.meta.url), "utf8"))
    .replace(/\r\n/g, "\n");

  const inline = source.split("d1.prepare(").slice(1)
    .filter((query) => query.trimStart().startsWith("`") || query.includes("`SELECT"))
    .map((query) => query.slice(0, query.indexOf("`,", query.indexOf("`")) + 1));
  const constant = (name) => {
    const start = duo.indexOf("`SELECT", duo.indexOf(`export const ${name} =`));
    return duo.slice(start, duo.indexOf("`;", start));
  };
  const duoSql = constant("HABITUAL_DUO_QUERY");
  const duoRecordSql = constant("DUO_RECORD_QUERY");
  // The recent-champion statement lives in lib/recent-champions.ts for the same reason.
  const recent = (await readFile(new URL("../lib/recent-champions.ts", import.meta.url), "utf8"))
    .replace(/\r\n/g, "\n");
  const recentStart = recent.indexOf("`SELECT", recent.indexOf("export const RECENT_CHAMPION_QUERY ="));
  const recentSql = recent.slice(recentStart, recent.indexOf("`;", recentStart));
  assert.match(source, /d1\.prepare\(RECENT_CHAMPION_QUERY\)/);
  const queries = [...inline, duoSql, duoRecordSql, recentSql];
  assert.equal(queries.length, 6, "expected six enrichment queries");

  for (const query of queries) {
    const bounded = /\bLIMIT\b/.test(query) || /ROW_NUMBER\(\)/.test(query) || /_at > \?/.test(query) ||
      /game_start_timestamp > \?/.test(query);
    assert.ok(bounded, `an enrichment query has no bound on how much it reads:\n${query.slice(0, 160)}`);
  }

  // And the dedup must group the window, not the table: GROUP BY has to sit
  // outside the LIMIT's subquery, never around the unbounded join.
  assert.ok(
    duoSql.indexOf("LIMIT") < duoSql.indexOf("GROUP BY player_id, activity_id"),
    "GROUP BY must run on the limited window, not before it",
  );
  // And the rosters must be reduced to counts inside the query. Shipping them
  // out to be parsed in the Worker is what took the site down.
  assert.match(duoSql, /json_each\(activity\.participants\)/);
  assert.match(duoSql, /COUNT\(\*\) AS games/);
  // Same for the record query: its window is bounded and its rosters are
  // reduced to a tally inside D1, not shipped out to be parsed.
  assert.match(duoRecordSql, /json_each\(mine\.participants\)/);
  assert.match(duoRecordSql, /COUNT\(\*\) AS games, SUM\(won\) AS wins/);

  // The wrapped's statements are bounded to the fixed 2026 window instead
  // of the whole history.
  const wrappedSource = (await readFile(new URL("../lib/wrapped-2026.ts", import.meta.url), "utf8"))
    .replace(/\r\n/g, "\n");
  const wrappedQueries = [
    "WRAPPED_TOTALS_QUERY",
    "WRAPPED_TIME_BUCKETS_QUERY",
    "WRAPPED_PLAYER_ROLE_QUERY",
    "WRAPPED_PLAYER_CHAMPION_QUERY",
    "WRAPPED_PLAYER_STREAK_QUERY",
    "WRAPPED_PLAYER_BEST_GAME_QUERY",
    "WRAPPED_PLAYER_DUO_QUERY",
  ].map((name) => {
    const declaration = wrappedSource.indexOf(`export const ${name} = `);
    const start = wrappedSource.indexOf("`", declaration) + 1;
    return wrappedSource.slice(start, wrappedSource.indexOf("`;", start));
  });
  assert.equal(wrappedQueries.length, 7);
  for (const query of wrappedQueries) {
    assert.ok(
      /\b(?:\w+\.)?game_start_timestamp >= \? AND (?:\w+\.)?game_start_timestamp < \?/.test(query),
      `a wrapped query is not bounded to 2026:\n${query.slice(0, 160)}`,
    );
  }
});

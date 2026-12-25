import { getD1 } from ".";
import {
  DUO_RECORD_QUERY,
  HABITUAL_DUO_QUERY,
  foldDuoRecords,
  parseParticipants,
  pickHabitualDuos,
  type DuoRecordRow,
  type DuoTallyRow,
} from "../lib/habitual-duos";
import { rankDuoRecords, type DuoRecord, type HabitualDuo, type LiveGame, type PlayerSnapshot, type Wrapped2026 } from "../lib/leaderboard";
import { peruWeekStartUtc } from "../lib/peru-time";
import { calculatePlaceDeltas } from "../lib/place-movement";
import {
  RECENT_CHAMPION_LOOKBACK_MS,
  RECENT_CHAMPION_QUERY,
  foldRecentChampions,
  type RecentChampionRow,
} from "../lib/recent-champions";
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
  type WrappedBestGameRow,
  type WrappedBucketRow,
  type WrappedChampionRow,
  type WrappedDuoRow,
  type WrappedPlayerRoleRow,
  type WrappedStreakRow,
  type WrappedTotalsRow,
} from "../lib/wrapped-2026";
import type { TrackerD1 } from "./lp-tracker-store";

/**
 * Resolves the signals the leaderboard payload already had the raw material for
 * but never exposed: recent form, the habitual challenge duo, place movement
 * since the previous ranking, any live SoloQ game, each champion's last month,
 * and the board-wide ranking of which pairs actually win together.
 *
 * Every query is best-effort — a missing migration or a slow read degrades the
 * card to its static state instead of failing the whole request.
 */

const RECENT_RESULT_COUNT = 5;
const DUO_LOOKBACK_MATCHES = 400;
/** A spectator session older than this is treated as finished but unlinked. */
const LIVE_SESSION_MAX_AGE_MS = 3 * 60 * 60 * 1_000;
/**
 * "Live" has to mean the tracker saw it live recently, not that something once
 * marked it active. A session whose row stops being written stays `active`
 * forever: Papipu's sat on the card for an hour after the game ended, its
 * `last_seen_at` frozen four minutes past kickoff. Why the writes stop is a
 * separate question; this is the guard that should have been here regardless,
 * because a card claiming a game that finished an hour ago is worse than no
 * card. The tracker confirms every minute, so a few of them is ample slack.
 */
const LIVE_SESSION_CONFIRMED_WITHIN_MS = 4 * 60 * 1_000;
/** Observations land every minute; the weekly baseline only needs a day of slack before Monday 00:00 Lima. */
const PLACE_DELTA_LOOKBACK_MS = 24 * 60 * 60 * 1_000;
/** Bounds the *scan*, not just the rows returned. Five matches back is days at
    most; without this the window function still sorted the whole table. */
const RECENT_RESULT_LOOKBACK_MS = 45 * 24 * 60 * 60 * 1_000;

type RecentRow = { player_id: string; won: number; game_start_timestamp: number };
type ObservationRow = { player_id: string; tier: string; division: string; league_points: number };
type LiveRow = {
  player_id: string;
  platform_game_id: string;
  game_started_at: number;
  champion_id: string | null;
  champion_name: string | null;
  participants: string | null;
};

/** Last five ranked results per player, ordered oldest to newest. */
async function readRecentResults(d1: TrackerD1, playerIds: readonly string[], now: number) {
  const byPlayer = new Map<string, boolean[]>();
  const rows = await d1.prepare(
    // Ranked inside the query rather than in the loop below. This used to select
    // every row for these players — 1,214 of them, growing with the season — sort
    // them, ship them all across, and then keep five per player. On a reader's
    // request, whose cost then rose with the whole history: the same shape that
    // had `/api/leaderboard` answering 503 twice in five.
    `SELECT player_id, won, game_start_timestamp
     FROM (
       SELECT player_id, won, game_start_timestamp,
              ROW_NUMBER() OVER (PARTITION BY player_id ORDER BY game_start_timestamp DESC) AS recency
       FROM player_match_stats
       WHERE player_id IN (SELECT value FROM json_each(?))
         AND game_start_timestamp > ?
     )
     WHERE recency <= ?
     ORDER BY player_id, game_start_timestamp DESC`,
  ).bind(
    JSON.stringify(playerIds),
    now - RECENT_RESULT_LOOKBACK_MS,
    RECENT_RESULT_COUNT,
  ).all<RecentRow>();

  for (const row of rows.results ?? []) {
    const current = byPlayer.get(row.player_id) ?? [];
    if (current.length >= RECENT_RESULT_COUNT) continue;
    current.push(row.won === 1);
    byPlayer.set(row.player_id, current);
  }
  // Collected newest-first above; the UI reads left-to-right as oldest-to-newest.
  for (const [playerId, results] of byPlayer) byPlayer.set(playerId, results.reverse());
  return byPlayer;
}

/** Each player's champions over the last month (see `RECENT_CHAMPION_QUERY`). */
async function readRecentChampions(d1: TrackerD1, playerIds: readonly string[], now: number) {
  const rows = await d1.prepare(RECENT_CHAMPION_QUERY)
    .bind(JSON.stringify(playerIds), now - RECENT_CHAMPION_LOOKBACK_MS)
    .all<RecentChampionRow>();
  return foldRecentChampions(rows.results ?? []);
}

/** Most frequent challenge-member pairing per player. */
async function readHabitualDuos(
  d1: TrackerD1,
  players: readonly Pick<PlayerSnapshot, "id" | "gameName">[],
) {
  const rows = await d1.prepare(HABITUAL_DUO_QUERY)
    .bind(
      JSON.stringify(players.map((player) => player.id)),
      JSON.stringify(players.map((player) => player.id)),
      DUO_LOOKBACK_MATCHES * players.length * 2,
      JSON.stringify(players.map((player) => player.id)),
    )
    .all<DuoTallyRow>();

  return pickHabitualDuos(rows.results ?? [], players);
}

/**
 * Every same-team pairing on the board, ranked. Shares the habitual duo's
 * window: the two read the same rosters, and one bound for both keeps a
 * reader's cost tied to a fixed number of matches rather than to the season.
 */
async function readDuoRecords(
  d1: TrackerD1,
  playerIds: readonly string[],
) {
  const rows = await d1.prepare(DUO_RECORD_QUERY)
    .bind(
      JSON.stringify(playerIds),
      DUO_LOOKBACK_MATCHES * playerIds.length,
      JSON.stringify(playerIds),
    )
    .all<DuoRecordRow>();

  return rankDuoRecords(foldDuoRecords(rows.results ?? []));
}

/**
 * Place movement since the start of the current Lima week (Monday 00:00),
 * measured against the last observation written at or before that boundary so
 * the arrow reflects an actual position change rather than raw LP drift or a
 * one-minute tick where nobody moved.
 */
async function readPlaceDeltas(
  d1: TrackerD1,
  players: readonly PlayerSnapshot[],
  rankScoreOf: (input: Pick<PlayerSnapshot, "tier" | "division" | "leaguePoints">) => number,
  now: number,
) {
  // Reads the fastest-growing table in the schema, so stay on its
  // (player_id, observed_at) index: one latest-row probe per player inside the
  // narrow window that ends at this week's Monday boundary. Never scan all of
  // rank_observations on a reader's request.
  const weekStart = peruWeekStartUtc(now);
  const rows = await d1.prepare(
    `SELECT o.player_id, o.tier, o.division, o.league_points
     FROM rank_observations o
     WHERE o.rowid IN (
       SELECT (
         SELECT r.rowid
         FROM rank_observations r
         WHERE r.player_id = j.value
           AND r.observed_at > ?
           AND r.observed_at <= ?
         ORDER BY r.observed_at DESC
         LIMIT 1
       )
       FROM json_each(?) AS j
     )`,
  ).bind(
    weekStart - PLACE_DELTA_LOOKBACK_MS,
    weekStart,
    JSON.stringify(players.map((player) => player.id)),
  ).all<ObservationRow>();

  const previous = rows.results ?? [];
  if (previous.length < 2) return new Map<string, number>();

  return calculatePlaceDeltas(players, previous, rankScoreOf);
}

/** Active spectator sessions recorded by the temporal LP tracker. */
async function readLiveGames(d1: TrackerD1, playerIds: readonly string[], now: number) {
  const rows = await d1.prepare(
    `SELECT player_id, platform_game_id, game_started_at, champion_id, champion_name, participants
     FROM tracked_game_sessions
     WHERE status = 'active'
       AND player_id IN (SELECT value FROM json_each(?))
       AND game_started_at > ?
       AND last_seen_at > ?
     ORDER BY game_started_at ASC`,
  ).bind(
    JSON.stringify(playerIds),
    now - LIVE_SESSION_MAX_AGE_MS,
    now - LIVE_SESSION_CONFIRMED_WITHIN_MS,
  ).all<LiveRow>();

  // Ordered oldest first and overwritten as we go, so the newest session wins.
  // A run killed mid-flight leaves its session `active` — that happened for
  // hours while the cron was failing — and without an order the stale row could
  // beat the real one, putting a game from the previous night on the card with
  // a ten-hour clock on it.
  const byPlayer = new Map<string, LiveGame>();
  for (const row of rows.results ?? []) {
    byPlayer.set(row.player_id, {
      platformGameId: row.platform_game_id,
      gameStartedAt: row.game_started_at,
      championId: row.champion_id ?? "",
      championName: row.champion_name ?? "",
      participants: parseParticipants(row.participants),
    });
  }
  return byPlayer;
}

/** The 2026 wrapped: bounded to the calendar year, absent when the read fails. */
async function readWrapped2026(d1: TrackerD1): Promise<Wrapped2026 | null> {
  const range = [WRAPPED_2026_START_MS, WRAPPED_2026_END_MS] as const;
  const [totals, buckets, roles, champions, streaks, bestGames, duos] = await Promise.all([
    d1.prepare(WRAPPED_TOTALS_QUERY)
      .bind(...range, ...range)
      .first<WrappedTotalsRow>(),
    d1.prepare(WRAPPED_TIME_BUCKETS_QUERY)
      .bind(...range)
      .all<WrappedBucketRow>(),
    d1.prepare(WRAPPED_PLAYER_ROLE_QUERY)
      .bind(...range)
      .all<WrappedPlayerRoleRow>(),
    d1.prepare(WRAPPED_PLAYER_CHAMPION_QUERY)
      .bind(...range)
      .all<WrappedChampionRow>(),
    d1.prepare(WRAPPED_PLAYER_STREAK_QUERY)
      .bind(...range)
      .all<WrappedStreakRow>(),
    d1.prepare(WRAPPED_PLAYER_BEST_GAME_QUERY)
      .bind(...range)
      .all<WrappedBestGameRow>(),
    d1.prepare(WRAPPED_PLAYER_DUO_QUERY)
      .bind(...range)
      .all<WrappedDuoRow>(),
  ]);
  if (!totals || (Number(totals.games) || 0) <= 0) return null;
  return foldWrapped2026({
    totals,
    buckets: buckets.results ?? [],
    roles: roles.results ?? [],
    champions: champions.results ?? [],
    streaks: streaks.results ?? [],
    bestGames: bestGames.results ?? [],
    duos: duos.results ?? [],
  });
}

export async function enrichPlayers(
  players: readonly PlayerSnapshot[],
  rankScoreOf: (input: Pick<PlayerSnapshot, "tier" | "division" | "leaguePoints">) => number,
  now = Date.now(),
  database?: TrackerD1,
): Promise<{ players: PlayerSnapshot[]; duos: DuoRecord[]; wrapped: Wrapped2026 | null }> {
  let d1: TrackerD1;
  try {
    d1 = database ?? await getD1();
  } catch {
    return { players: [...players], duos: [], wrapped: null };
  }

  const playerIds = players.map((player) => player.id);
  const [recentResults, habitualDuos, placeDeltas, liveGames, duos, recentChampions, wrapped] = await Promise.all([
    readRecentResults(d1, playerIds, now).catch(() => new Map<string, boolean[]>()),
    readHabitualDuos(d1, players).catch(() => new Map<string, HabitualDuo>()),
    readPlaceDeltas(d1, players, rankScoreOf, now).catch(() => new Map<string, number>()),
    readLiveGames(d1, playerIds, now).catch(() => new Map<string, LiveGame>()),
    readDuoRecords(d1, playerIds).catch(() => [] as DuoRecord[]),
    // A failed read leaves the field out rather than empty: empty would say
    // nobody played anything this month, and every bar would go grey.
    readRecentChampions(d1, playerIds, now).catch(() => null),
    readWrapped2026(d1).catch(() => null),
  ]);

  return {
    players: players.map((player) => ({
      ...player,
      recentResults: recentResults.get(player.id) ?? [],
      habitualDuo: habitualDuos.get(player.id) ?? null,
      placeDelta: placeDeltas.get(player.id) ?? 0,
      liveGame: liveGames.get(player.id) ?? null,
      ...(recentChampions ? { recentChampions: recentChampions.get(player.id) ?? {} } : {}),
    })),
    duos,
    wrapped,
  };
}

import {
  wilsonLowerBound,
  type PlayerRole,
  type Wrapped2026,
  type WrappedBestGame,
  type WrappedChampion,
  type WrappedDuo,
  type WrappedPlayer,
} from "./leaderboard.ts";

/** The wrapped covers the 2026 calendar year in Lima: UTC-5, no DST. */
export const WRAPPED_2026_START_MS = Date.UTC(2026, 0, 1, 5);
export const WRAPPED_2026_END_MS = Date.UTC(2027, 0, 1, 5);

/** For its first 30 days, Wrapped takes the top-bar Gaspi door. */
export const WRAPPED_2026_TAKEOVER_START_MS = Date.UTC(2026, 11, 24, 5);
export const WRAPPED_2026_TAKEOVER_END_MS = WRAPPED_2026_TAKEOVER_START_MS + 30 * 24 * 60 * 60 * 1_000;

export function isWrapped2026Takeover(now: number) {
  return now >= WRAPPED_2026_TAKEOVER_START_MS && now < WRAPPED_2026_TAKEOVER_END_MS;
}

/** A champion needs this many 2026 games to be called a player's best. */
export const WRAPPED_BEST_CHAMPION_MIN_GAMES = 5;

/**
 * One row for the whole year: match-level totals come from `ranked_matches`
 * (one row per game), while combat totals sum the per-player stats rows.
 * Both read only the fixed 2026 window, never the whole history.
 */
export const WRAPPED_TOTALS_QUERY = `
  WITH matches AS (
    SELECT match_id, duration_seconds
    FROM ranked_matches
    WHERE game_start_timestamp >= ? AND game_start_timestamp < ?
  ),
  stats AS (
    SELECT kills, deaths, assists
    FROM player_match_stats
    WHERE game_start_timestamp >= ? AND game_start_timestamp < ?
  )
  SELECT
    (SELECT COUNT(*) FROM matches) AS games,
    (SELECT COALESCE(SUM(duration_seconds), 0) FROM matches) AS duration_seconds,
    (SELECT COALESCE(MAX(duration_seconds), 0) FROM matches) AS longest_duration_seconds,
    (SELECT match_id FROM matches ORDER BY duration_seconds DESC, match_id ASC LIMIT 1) AS longest_match_id,
    (SELECT COALESCE(SUM(kills), 0) FROM stats) AS kills,
    (SELECT COALESCE(SUM(deaths), 0) FROM stats) AS deaths,
    (SELECT COALESCE(SUM(assists), 0) FROM stats) AS assists`;

/** Month (Lima), weekday (0 Sunday) and hour (0-23) game counts. */
export const WRAPPED_TIME_BUCKETS_QUERY = `
  WITH year_matches AS (
    SELECT
      CAST(strftime('%m', game_start_timestamp / 1000, 'unixepoch', '-5 hours') AS INTEGER) AS month,
      CAST(strftime('%w', game_start_timestamp / 1000, 'unixepoch', '-5 hours') AS INTEGER) AS weekday,
      CAST(strftime('%H', game_start_timestamp / 1000, 'unixepoch', '-5 hours') AS INTEGER) AS hour
    FROM ranked_matches
    WHERE game_start_timestamp >= ? AND game_start_timestamp < ?
  )
  SELECT 'month' AS kind, month AS bucket, COUNT(*) AS games FROM year_matches GROUP BY month
  UNION ALL
  SELECT 'weekday', weekday, COUNT(*) FROM year_matches GROUP BY weekday
  UNION ALL
  SELECT 'hour', hour, COUNT(*) FROM year_matches GROUP BY hour`;

/** Per-player totals, highlights and role games, in one pass over the year's stats. */
export const WRAPPED_PLAYER_ROLE_QUERY = `
  SELECT s.player_id, s.role,
         COUNT(*) AS games,
         COALESCE(SUM(s.won), 0) AS wins,
         COALESCE(SUM(s.kills), 0) AS kills,
         COALESCE(SUM(s.deaths), 0) AS deaths,
         COALESCE(SUM(s.assists), 0) AS assists,
         COALESCE(SUM(m.duration_seconds), 0) AS duration_seconds,
         COALESCE(MAX(s.kills), 0) AS best_kills,
         COALESCE(SUM(CASE WHEN s.kills >= 10 THEN 1 ELSE 0 END), 0) AS ten_kill_games,
         COALESCE(SUM(CASE WHEN s.deaths = 0 THEN 1 ELSE 0 END), 0) AS clean_games
  FROM player_match_stats s
  JOIN ranked_matches m ON m.match_id = s.match_id
  WHERE s.game_start_timestamp >= ? AND s.game_start_timestamp < ?
  GROUP BY s.player_id, s.role`;

/** Per-player champion counts for most played, best, and the year's top list. */
export const WRAPPED_PLAYER_CHAMPION_QUERY = `
  SELECT player_id, champion_id, champion_name,
         COUNT(*) AS games,
         COALESCE(SUM(won), 0) AS wins
  FROM player_match_stats
  WHERE game_start_timestamp >= ? AND game_start_timestamp < ?
  GROUP BY player_id, champion_id, champion_name`;

/** Each player's longest run of wins in the year, one row per player. */
export const WRAPPED_PLAYER_STREAK_QUERY = `
  WITH year_stats AS (
    SELECT player_id, match_id, game_start_timestamp, won,
           ROW_NUMBER() OVER (
             PARTITION BY player_id
             ORDER BY game_start_timestamp, match_id
           ) AS seq
    FROM player_match_stats
    WHERE game_start_timestamp >= ? AND game_start_timestamp < ?
  ),
  runs AS (
    SELECT player_id, won,
           seq - ROW_NUMBER() OVER (PARTITION BY player_id, won ORDER BY seq) AS grp
    FROM year_stats
  )
  SELECT player_id, MAX(length) AS best_win_streak
  FROM (
    SELECT player_id, COUNT(*) AS length
    FROM runs
    WHERE won = 1
    GROUP BY player_id, grp
  )
  GROUP BY player_id`;

/** Each player's best game of the year, picked by the query's window function. */
export const WRAPPED_PLAYER_BEST_GAME_QUERY = `
  WITH year_stats AS (
    SELECT player_id, match_id, champion_id, champion_name,
           kills, deaths, assists, won, game_start_timestamp,
           ROW_NUMBER() OVER (
             PARTITION BY player_id
             ORDER BY kills DESC, deaths ASC, won DESC, game_start_timestamp DESC, match_id DESC
           ) AS game_rank
    FROM player_match_stats
    WHERE game_start_timestamp >= ? AND game_start_timestamp < ?
  )
  SELECT player_id, match_id, champion_id, champion_name, kills, deaths, assists, won
  FROM year_stats
  WHERE game_rank = 1`;

/**
 * Every same-team pairing between roster members inside 2026, with the games
 * and wins they shared. Folded to one favorite teammate per player in JS, so
 * ties are resolved by wins and then the peer's id, never by SQL row order.
 */
export const WRAPPED_PLAYER_DUO_QUERY = `
  SELECT s.player_id AS player_id,
         json_extract(participant.value, '$.challengePlayerId') AS peer_id,
         COUNT(*) AS games,
         COALESCE(SUM(s.won), 0) AS wins
  FROM player_match_stats s
  JOIN ranked_matches m ON m.match_id = s.match_id
  JOIN json_each(m.participants) AS participant
  WHERE s.game_start_timestamp >= ? AND s.game_start_timestamp < ?
    AND json_extract(participant.value, '$.challengePlayerId') IS NOT NULL
    AND json_extract(participant.value, '$.challengePlayerId') <> s.player_id
    AND json_extract(participant.value, '$.teamId') = (
      SELECT json_extract(own.value, '$.teamId')
      FROM json_each(m.participants) AS own
      WHERE json_extract(own.value, '$.challengePlayerId') = s.player_id
    )
  GROUP BY s.player_id, peer_id
  ORDER BY s.player_id, games DESC, wins DESC, peer_id`;

export type WrappedTotalsRow = {
  games: number;
  duration_seconds: number;
  longest_duration_seconds: number;
  longest_match_id: string | null;
  kills: number;
  deaths: number;
  assists: number;
};

export type WrappedBucketRow = {
  kind: string;
  bucket: number;
  games: number;
};

export type WrappedPlayerRoleRow = {
  player_id: string;
  role: string;
  games: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
  duration_seconds: number;
  best_kills: number;
  ten_kill_games: number;
  clean_games: number;
};

export type WrappedStreakRow = {
  player_id: string;
  best_win_streak: number;
};

export type WrappedBestGameRow = {
  player_id: string;
  match_id: string;
  champion_id: string;
  champion_name: string;
  kills: number;
  deaths: number;
  assists: number;
  won: number;
};

export type WrappedDuoRow = {
  player_id: string;
  peer_id: string;
  games: number;
  wins: number;
};

export type WrappedChampionRow = {
  player_id: string;
  champion_id: string;
  champion_name: string;
  games: number;
  wins: number;
};

const PLAYER_ROLES: readonly PlayerRole[] = ["TOP", "JUNGLE", "MIDDLE", "BOTTOM", "UTILITY", "UNKNOWN"];

function asPlayerRole(role: string): PlayerRole {
  return (PLAYER_ROLES as readonly string[]).includes(role) ? role as PlayerRole : "UNKNOWN";
}

function asWrappedChampion(champion: WrappedChampion): WrappedChampion {
  return { id: champion.id, name: champion.name, games: champion.games, wins: champion.wins };
}

function mostPlayedChampion(champions: readonly WrappedChampion[]): WrappedChampion | null {
  const picked = [...champions].sort((a, b) =>
    b.games - a.games || b.wins - a.wins || a.name.localeCompare(b.name))[0];
  return picked ? asWrappedChampion(picked) : null;
}

function bestChampion(champions: readonly WrappedChampion[]): WrappedChampion | null {
  const picked = champions
    .filter((champion) => champion.games >= WRAPPED_BEST_CHAMPION_MIN_GAMES)
    .sort((a, b) =>
      wilsonLowerBound(b.wins, b.games) - wilsonLowerBound(a.wins, a.games) ||
      b.games - a.games ||
      b.wins - a.wins ||
      a.name.localeCompare(b.name))[0];
  return picked ? asWrappedChampion(picked) : null;
}

/** The worst of a player's tried champions, never the same one already called best. */
function worstChampion(
  champions: readonly WrappedChampion[],
  best: WrappedChampion | null,
): WrappedChampion | null {
  const picked = champions
    .filter((champion) => champion.games >= WRAPPED_BEST_CHAMPION_MIN_GAMES && champion.id !== best?.id)
    .sort((a, b) =>
      a.wins / a.games - b.wins / b.games ||
      b.games - a.games ||
      a.wins - b.wins ||
      a.name.localeCompare(b.name))[0];
  return picked ? asWrappedChampion(picked) : null;
}

type BucketPeak = { bucket: number; games: number };

export function foldWrapped2026(input: {
  totals: WrappedTotalsRow;
  buckets: readonly WrappedBucketRow[];
  roles: readonly WrappedPlayerRoleRow[];
  champions: readonly WrappedChampionRow[];
  streaks: readonly WrappedStreakRow[];
  bestGames: readonly WrappedBestGameRow[];
  duos: readonly WrappedDuoRow[];
}): Wrapped2026 {
  const players = new Map<string, WrappedPlayer>();
  const playerChampions = new Map<string, Map<string, WrappedChampion>>();
  const yearChampions = new Map<string, WrappedChampion>();
  const totalRoles: Partial<Record<PlayerRole, number>> = {};

  const playerFor = (playerId: string) => {
    let player = players.get(playerId);
    if (!player) {
      player = {
        playerId,
        games: 0,
        wins: 0,
        kills: 0,
        deaths: 0,
        assists: 0,
        durationSeconds: 0,
        roles: {},
        mostPlayed: null,
        best: null,
        worst: null,
        championPool: 0,
        bestKills: 0,
        bestGame: null,
        tenKillGames: 0,
        cleanGames: 0,
        bestWinStreak: 0,
        duo: null,
      };
      players.set(playerId, player);
    }
    return player;
  };

  for (const row of input.roles) {
    const games = Number(row.games) || 0;
    const role = asPlayerRole(row.role);
    const player = playerFor(row.player_id);
    player.games += games;
    player.wins += Number(row.wins) || 0;
    player.kills += Number(row.kills) || 0;
    player.deaths += Number(row.deaths) || 0;
    player.assists += Number(row.assists) || 0;
    player.durationSeconds += Number(row.duration_seconds) || 0;
    player.bestKills = Math.max(player.bestKills, Number(row.best_kills) || 0);
    player.tenKillGames += Number(row.ten_kill_games) || 0;
    player.cleanGames += Number(row.clean_games) || 0;
    player.roles[role] = (player.roles[role] ?? 0) + games;
    totalRoles[role] = (totalRoles[role] ?? 0) + games;
  }

  for (const row of input.champions) {
    const games = Number(row.games) || 0;
    const wins = Number(row.wins) || 0;
    playerFor(row.player_id);
    const byChampion = playerChampions.get(row.player_id) ?? new Map<string, WrappedChampion>();
    const current = byChampion.get(row.champion_id);
    if (current) {
      current.games += games;
      current.wins += wins;
      if (!current.name && row.champion_name) current.name = row.champion_name;
    } else {
      byChampion.set(row.champion_id, {
        id: row.champion_id,
        name: row.champion_name || row.champion_id,
        games,
        wins,
      });
    }
    // The year's list aggregates the same rows as the player's list, so a
    // champion whose name arrives split across rows still counts in full.
    const yearChampion = yearChampions.get(row.champion_id);
    if (yearChampion) {
      yearChampion.games += games;
      yearChampion.wins += wins;
      if (!yearChampion.name && row.champion_name) yearChampion.name = row.champion_name;
    } else {
      yearChampions.set(row.champion_id, {
        id: row.champion_id,
        name: row.champion_name || row.champion_id,
        games,
        wins,
      });
    }
    playerChampions.set(row.player_id, byChampion);
  }

  for (const [playerId, championMap] of playerChampions) {
    const player = players.get(playerId);
    if (!player) continue;
    const champions = [...championMap.values()];
    player.championPool = champions.length;
    player.mostPlayed = mostPlayedChampion(champions);
    player.best = bestChampion(champions);
    player.worst = worstChampion(champions, player.best);
  }

  for (const row of input.streaks) {
    const player = playerFor(row.player_id);
    player.bestWinStreak = Math.max(player.bestWinStreak, Number(row.best_win_streak) || 0);
  }

  for (const row of input.bestGames) {
    const player = playerFor(row.player_id);
    const bestGame: WrappedBestGame = {
      matchId: row.match_id,
      championId: row.champion_id,
      championName: row.champion_name || row.champion_id,
      kills: Number(row.kills) || 0,
      deaths: Number(row.deaths) || 0,
      assists: Number(row.assists) || 0,
      won: Number(row.won) === 1,
    };
    player.bestGame = bestGame;
    player.bestKills = Math.max(player.bestKills, bestGame.kills);
  }

  const duoByPlayer = new Map<string, WrappedDuo>();
  for (const row of input.duos) {
    const games = Number(row.games) || 0;
    if (games <= 0 || row.player_id === row.peer_id) continue;
    const wins = Math.min(games, Math.max(0, Number(row.wins) || 0));
    const candidate: WrappedDuo = { playerId: row.peer_id, games, wins };
    const current = duoByPlayer.get(row.player_id);
    const better = !current ||
      candidate.games > current.games ||
      (candidate.games === current.games && candidate.wins > current.wins) ||
      (candidate.games === current.games && candidate.wins === current.wins &&
        candidate.playerId.localeCompare(current.playerId) < 0);
    if (better) duoByPlayer.set(row.player_id, candidate);
  }
  for (const [playerId, duo] of duoByPlayer) {
    const player = players.get(playerId);
    if (player) player.duo = duo;
  }

  let peakMonth: BucketPeak | null = null;
  let peakWeekday: BucketPeak | null = null;
  let peakHour: BucketPeak | null = null;
  for (const row of input.buckets) {
    const bucket = Number(row.bucket);
    const games = Number(row.games) || 0;
    const better = (current: BucketPeak | null) =>
      current === null || games > current.games || (games === current.games && bucket < current.bucket);
    if (row.kind === "month" && bucket >= 1 && bucket <= 12 && better(peakMonth)) {
      peakMonth = { bucket, games };
    } else if (row.kind === "weekday" && bucket >= 0 && bucket <= 6 && better(peakWeekday)) {
      peakWeekday = { bucket, games };
    } else if (row.kind === "hour" && bucket >= 0 && bucket <= 23 && better(peakHour)) {
      peakHour = { bucket, games };
    }
  }

  const topChampions = [...yearChampions.values()]
    .sort((a, b) => b.games - a.games || b.wins - a.wins || a.name.localeCompare(b.name))
    .slice(0, 5)
    .map(asWrappedChampion);

  const orderedPlayers = [...players.values()].sort((a, b) =>
    b.durationSeconds - a.durationSeconds ||
    b.games - a.games ||
    a.playerId.localeCompare(b.playerId));

  return {
    year: 2026,
    totals: {
      games: Number(input.totals.games) || 0,
      durationSeconds: Number(input.totals.duration_seconds) || 0,
      longestDurationSeconds: Number(input.totals.longest_duration_seconds) || 0,
      longestMatchId: input.totals.longest_match_id ?? null,
      kills: Number(input.totals.kills) || 0,
      deaths: Number(input.totals.deaths) || 0,
      assists: Number(input.totals.assists) || 0,
    },
    time: {
      peakMonth: peakMonth ? { month: peakMonth.bucket, games: peakMonth.games } : null,
      peakWeekday: peakWeekday ? { weekday: peakWeekday.bucket, games: peakWeekday.games } : null,
      peakHour: peakHour ? { hour: peakHour.bucket, games: peakHour.games } : null,
    },
    roles: totalRoles,
    topChampions,
    players: orderedPlayers,
  };
}

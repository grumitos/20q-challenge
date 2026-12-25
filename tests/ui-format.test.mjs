import assert from "node:assert/strict";
import test from "node:test";

import {
  bestChampionViews,
  byWinRate,
  championDisplayName,
  championShortName,
  championIconUrl,
  championKey,
  championView,
  duoView,
  firstName,
  formSlots,
  formatAge,
  formatDuration,
  formatLimaTime,
  formatLpChange,
  kdaRatio,
  kdaValue,
  lpChangeTone,
  matchDetailsUrl,
  mostPlayedChampionViews,
  peerNames,
  perGameAverages,
  profileUrl,
  rankAsset,
  rankLabel,
  recentRecordText,
  roleShares,
  winRateTone,
} from "../lib/ui-format.ts";

test("names ranks and crests the way the board prints them", () => {
  assert.equal(rankLabel({ tier: "PLATINUM", division: "IV" }), "Platino IV");
  assert.equal(rankLabel({ tier: "MASTER", division: "" }), "Maestro");
  assert.equal(rankAsset("GOLD"), "/ranks/gold.png");
  // Unranked borrows Iron's crest; the stylesheet drains it.
  assert.equal(rankAsset("UNRANKED"), "/ranks/iron.png");
});

test("calls a player by the first word of their Riot ID", () => {
  assert.equal(firstName("  INTI   VIRAC0NCHA "), "INTI");
  assert.equal(firstName("Mamimu"), "Mamimu");
  assert.equal(firstName("   "), "   ");
});

test("formats ages, durations and Lima wall-clock time", () => {
  const now = Date.UTC(2026, 8, 29, 5, 0, 0);
  assert.equal(formatAge(now - 20_000, now), "ahora");
  assert.equal(formatAge(now - 57 * 60_000, now), "hace 57 min");
  assert.equal(formatAge(now - 5 * 3_600_000, now), "hace 5 h");
  assert.equal(formatAge(now - 30 * 86_400_000, now), "hace 30 d");
  assert.equal(formatDuration(2288), "38:08");
  // Lima is UTC-5 all year.
  assert.equal(formatLimaTime("2026-09-29T05:01:51.034Z"), "00:01");
});

test("writes PL changes with a real minus sign and admits when there is no evidence", () => {
  const observed = (value) => ({ status: "observed", value, source: "rank_snapshot_delta", beforeObservedAt: "", afterObservedAt: "" });
  assert.equal(formatLpChange(observed(17)), "+17 PL");
  assert.equal(formatLpChange(observed(-23)), "−23 PL");
  assert.equal(formatLpChange(observed(0)), "0 PL");
  assert.equal(formatLpChange({ status: "pending", reason: "league_state_not_updated" }), "Calculando…");
  assert.equal(formatLpChange({ status: "unavailable", reason: "no_before_snapshot" }), null);
  // A remake never moved the rank, whatever the evidence says.
  assert.equal(formatLpChange(observed(-18), true), "0 PL");
});

test("keeps five form slots, padding missing games as empty ones on the left", () => {
  assert.deepEqual(formSlots([]).slots, ["empty", "empty", "empty", "empty", "empty"]);
  assert.equal(formSlots([]).label, "Sin partidas recientes registradas");
  const partial = formSlots([false, false]);
  assert.deepEqual(partial.slots, ["empty", "empty", "empty", "loss", "loss"]);
  assert.equal(partial.text, "0V 2D");
  const full = formSlots([true, true, true, false, true, false]);
  assert.deepEqual(full.slots, ["win", "win", "loss", "win", "loss"]);
  assert.equal(full.label, "Últimas 5: 3 victorias y 2 derrotas");
});

test("orders champions by the Wilson bound and colours them by the rounded winrate", () => {
  const counts = {
    Nautilus: { id: "Nautilus", name: "Nautilus", games: 20, wins: 12 },
    Maokai: { id: "Maokai", name: "Maokai", games: 3, wins: 3 },
    MissFortune: { id: "MissFortune", name: "MissFortune", games: 28, wins: 14 },
    Yone: { id: "Yone", name: "Yone", games: 2, wins: 0 },
  };
  const best = bestChampionViews(counts, 3);
  assert.deepEqual(best.map((champion) => champion.id), ["Nautilus", "Maokai", "MissFortune"]);
  assert.equal(best[0].winRate, 60);
  assert.ok(best[0].adjusted < best[0].winRate, "the adjusted bar sits below the observed one");
  assert.equal(best[2].name, "Miss Fortune");

  assert.deepEqual(mostPlayedChampionViews(counts, 2).map((champion) => champion.id), ["MissFortune", "Nautilus"]);
  // The colour follows the percentage as displayed: 50.2% prints "50%" and stays grey.
  assert.equal(championView({ id: "A", name: "A", games: 1000, wins: 546 }).tone, "win");
  assert.equal(championView({ id: "B", name: "B", games: 1000, wins: 502 }).tone, "even");
  assert.equal(championView({ id: "C", name: "C", games: 100, wins: 49 }).tone, "loss");
});

test("lists the picked champions by winrate and carries each one's last month", () => {
  const counts = {
    Nautilus: { id: "Nautilus", name: "Nautilus", games: 20, wins: 12 },
    Maokai: { id: "Maokai", name: "Maokai", games: 3, wins: 3 },
    MissFortune: { id: "MissFortune", name: "MissFortune", games: 28, wins: 14 },
    Fiddlesticks: { id: "Fiddlesticks", name: "Fiddlesticks", games: 9, wins: 5 },
  };
  // Picked by confidence (Nautilus first, for the art), read by winrate.
  const picks = bestChampionViews(counts, 3);
  assert.equal(picks[0].id, "Nautilus");
  assert.deepEqual(byWinRate(picks).map((champion) => champion.id), ["Maokai", "Nautilus", "MissFortune"]);

  // Without recent records the views say nothing about the month; with them, a
  // champion not played lately is null and a played one carries its record.
  assert.equal(picks[0].recent, undefined);
  const recent = { Nautilus: { games: 4, wins: 1 }, FiddleSticks: { games: 2, wins: 2 } };
  const views = bestChampionViews(counts, 4, recent);
  const byId = Object.fromEntries(views.map((champion) => [champion.id, champion]));
  assert.deepEqual(byId.Nautilus.recent, { games: 4, wins: 1, winRate: 25, tone: "loss" });
  assert.equal(byId.Maokai.recent, null);
  // Match-V5 and the seed spell a few ids differently; the month still finds them.
  assert.deepEqual(byId.Fiddlesticks.recent, { games: 2, wins: 2, winRate: 100, tone: "win" });
  assert.equal(recentRecordText(byId.Nautilus), "últimos 30 días: 25% en 4 partidas");
  assert.equal(recentRecordText(byId.Maokai), "sin partidas en los últimos 30 días");
  assert.equal(recentRecordText(picks[0]), "");
  // The one name longer than the column goes by its first word.
  assert.equal(championShortName("Nunu y Willump"), "Nunu");
  assert.equal(championShortName("Heimerdinger"), "Heimerdinger");
});

test("inks results green, red or grey, judged on what the board prints", () => {
  assert.equal(winRateTone(50.1, 10, 1), "win");
  assert.equal(winRateTone(50.04, 10, 1), "even", "printed as 50.0%");
  assert.equal(winRateTone(49.9, 10, 1), "loss");
  assert.equal(winRateTone(50, 2), "even");
  assert.equal(winRateTone(0, 0), "even", "no games is not a loss");
  const observed = (value) => ({ status: "observed", value, source: "rank_snapshot_delta", beforeObservedAt: "", afterObservedAt: "" });
  assert.equal(lpChangeTone(observed(19)), "win");
  assert.equal(lpChangeTone(observed(-23)), "loss");
  assert.equal(lpChangeTone(observed(0)), "neutral", "0 PL is grey, not a win");
  assert.equal(lpChangeTone(observed(-23), true), "neutral", "a remake is grey whatever the ladder says");
  assert.equal(lpChangeTone({ status: "pending" }), "pending");
});

test("maps Match-V5 champion keys to names and Data Dragon assets", () => {
  assert.equal(championDisplayName({ id: "Chogath", name: "Chogath" }), "Cho'Gath");
  assert.equal(championDisplayName({ id: "MonkeyKing", name: "MonkeyKing" }), "Wukong");
  assert.equal(championDisplayName({ id: "Chogath", name: "Cho'Gath" }), "Cho'Gath");
  assert.equal(championDisplayName({ id: "Chogath", name: "" }), "Cho'Gath");
  assert.equal(championDisplayName({ id: "Lux", name: "" }), "Lux");
  assert.equal(championKey("FiddleSticks"), "Fiddlesticks");
  assert.equal(championIconUrl("16.19.1", "FiddleSticks"), "https://ddragon.leagueoflegends.com/cdn/16.19.1/img/champion/Fiddlesticks.png");
});

test("links players and matches to League of Graphs", () => {
  assert.equal(profileUrl({ gameName: "INTI VIRAC0NCHA", tagLine: "20CM" }), "https://www.leagueofgraphs.com/summoner/las/INTI%20VIRAC0NCHA-20CM");
  assert.equal(matchDetailsUrl("LA2_1627286623"), "https://www.leagueofgraphs.com/match/las/1627286623");
  assert.equal(matchDetailsUrl("NA1_123"), null);
});

test("names match companions by their current Riot ID, not the one stored with the match", () => {
  const roster = [
    { id: "papipu", gameName: "Papipu" },
    { id: "wonder-boi", gameName: "regigig4s" },
    { id: "inti", gameName: "INTI VIRAC0NCHA" },
  ];
  const participant = (gameName, challengePlayerId) => ({ championId: "Lux", championName: "Lux", teamId: 100, gameName, tagLine: "x", challengePlayerId });
  const names = peerNames([
    participant("Papipu", "papipu"),
    participant("Wonder Boi", "wonder-boi"),
    participant("INTI VIRAC0NCHA", "inti"),
    participant("Stranger", null),
  ], "papipu", roster);
  assert.deepEqual(names, ["regigig4s", "INTI"]);
});

test("spreads roles most played first with bars relative to the main role", () => {
  const shares = roleShares({ MIDDLE: 205, BOTTOM: 150, UTILITY: 137, JUNGLE: 61, TOP: 57, UNKNOWN: 1 });
  assert.deepEqual(shares.map((entry) => entry.label), ["Mid", "ADC", "Support", "Jungla", "Top"]);
  assert.equal(shares[0].bar, 100);
  assert.equal(shares[0].share, 34);
  assert.equal(shares[1].bar, 73);
  assert.deepEqual(roleShares({}), []);
});

test("derives averages, KDA ratios and duo figures", () => {
  assert.equal(kdaValue(3, 0, 5), 8);
  assert.equal(kdaRatio(6, 12, 8), "1.2");
  assert.equal(kdaRatio(3, 0, 5), "8.0");
  assert.equal(perGameAverages({ games: 611, kills: 3987, deaths: 4006, assists: 5332 }), "6.5 / 6.6 / 8.7");
  assert.equal(perGameAverages({ games: 0, kills: 0, deaths: 0, assists: 0 }), null);
  const duo = duoView({ games: 106, wins: 58, score: 0.423 });
  assert.equal(duo.losses, 48);
  assert.equal(duo.winRate.toFixed(1), "54.7");
  assert.equal(duo.adjusted.toFixed(1), "42.3");
  assert.equal(duo.tone, "win");
  assert.equal(duoView({ games: 20, wins: 10, score: 0.3 }).tone, "even");
});

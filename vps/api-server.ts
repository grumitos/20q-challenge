import { timingSafeEqual } from "node:crypto";
import { readLeaderboardCache } from "../db/leaderboard-cache.ts";
import { enrichPlayers } from "../db/player-enrichment.ts";
import { rankScore } from "../lib/leaderboard.ts";
import { handleApiRequest, PRODUCTION_WEB_ORIGIN } from "./api-handler.ts";
import { openBunTrackerDatabase } from "./bun-sqlite.ts";

const publicWebOrigin = (process.env.PUBLIC_WEB_ORIGIN ?? PRODUCTION_WEB_ORIGIN).trim();
const hostname = (process.env.HOST ?? "127.0.0.1").trim() || "127.0.0.1";
const port = Number(process.env.PORT ?? 8200);
const originTokenRaw = (process.env.ORIGIN_TOKEN ?? "").trim();
const originToken = originTokenRaw ? Buffer.from(originTokenRaw, "utf8") : null;

function hasValidOriginToken(request: Request): boolean {
  if (!originToken) return true;
  const provided = Buffer.from(request.headers.get("x-origin-token") ?? "", "utf8");
  return provided.byteLength === originToken.byteLength && timingSafeEqual(provided, originToken);
}

const { database, d1 } = await openBunTrackerDatabase();
const server = Bun.serve({
  hostname,
  port,
  fetch(request) {
    if (!hasValidOriginToken(request)) {
      return new Response("Forbidden", { status: 403 });
    }
    return handleApiRequest(request, {
      publicWebOrigin,
      readCache: () => readLeaderboardCache(d1),
      enrich: (players, now) => enrichPlayers(players, rankScore, now, d1),
    });
  },
});

function close() {
  void server.stop().finally(() => database.close());
}

process.once("SIGTERM", close);
process.once("SIGINT", close);
console.log(JSON.stringify({ event: "20q_api", status: "ready", port }));

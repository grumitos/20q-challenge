import type { PlayerSnapshot, Wrapped2026, WrappedChampion } from "../../lib/leaderboard";
import {
  championDisplayName,
  championIconUrl,
  championSplashUrl,
  championView,
  firstName,
  kdaRatio,
  roleShares,
  winRateTone,
} from "../../lib/ui-format";
import { Avatar, ChampionBars, RoleBarList } from "./primitives";

const MONTHS = [
  "Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio",
  "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre",
] as const;
const WEEKDAYS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"] as const;
const NUMBER_FORMAT = new Intl.NumberFormat("es-PE");

function formatCount(value: number) {
  return NUMBER_FORMAT.format(Math.max(0, Math.round(value)));
}

function formatHours(seconds: number) {
  return formatCount(seconds / 3600);
}

function formatLongDuration(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(safe / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest > 0 ? `${hours} h ${String(rest).padStart(2, "0")} min` : `${hours} h`;
}

function formatWinRate(wins: number, games: number) {
  return games > 0 ? `${((wins / games) * 100).toFixed(1)}%` : "—";
}

function ChampionChip({ champion, version, label }: {
  champion: WrappedChampion;
  version: string;
  label: string;
}) {
  const name = championDisplayName({ id: champion.id, name: champion.name });
  const winRate = Math.round((champion.wins / Math.max(1, champion.games)) * 100);
  return (
    <span className="wrapped__champ">
      <span className="portrait" style={{ width: 26, height: 26 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={championIconUrl(version, champion.id)} alt="" width={26} height={26} loading="lazy" decoding="async" />
      </span>
      <span className="wrapped__champ-copy">
        <span className="wrapped__champ-top">
          <b translate="no">{name}</b>
          <small className="mono">{champion.games}p · {winRate}%</small>
        </span>
        <small className="wrapped__champ-label">{label}</small>
      </span>
    </span>
  );
}

/** The year's favourite and the year's best, folded into one chip when they are the same champion. */
function ChampionSet({ entry, version }: { entry: Wrapped2026["players"][number]; version: string }) {
  const { mostPlayed, best } = entry;
  if (!mostPlayed && !best) return null;
  const same = mostPlayed !== null && best !== null && mostPlayed.id === best.id;
  return (
    <div className="wrapped__champs">
      {same ? (
        <ChampionChip champion={mostPlayed} version={version} label="Más jugado y mejor" />
      ) : (
        <>
          {mostPlayed ? <ChampionChip champion={mostPlayed} version={version} label="Más jugado" /> : null}
          {best ? <ChampionChip champion={best} version={version} label="Mejor campeón" /> : null}
        </>
      )}
    </div>
  );
}

function WrappedPlayerCard({ entry, player, version, place, maxDurationSeconds }: {
  entry: Wrapped2026["players"][number];
  player: PlayerSnapshot | undefined;
  version: string;
  place: number;
  maxDurationSeconds: number;
}) {
  const mainRole = roleShares(entry.roles)[0];
  const name = player ? firstName(player.gameName) : entry.playerId;
  const winRate = entry.games > 0 ? (entry.wins / entry.games) * 100 : 0;
  const winRateLabel = winRateTone(winRate, entry.games, 1);
  const share = maxDurationSeconds > 0 ? Math.max(0, Math.min(100, Math.round((entry.durationSeconds / maxDurationSeconds) * 100))) : 0;
  const lead = place === 1;
  const podium = place === 2 || place === 3;
  const splash = lead ? entry.mostPlayed?.id ?? entry.best?.id : null;
  const className = `wrapped__player${lead ? " is-lead" : podium ? ` is-podium place-${place}` : ""}`;
  return (
    <article className={className}>
      {splash ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="wrapped__player-art" src={championSplashUrl(splash)} alt="" aria-hidden="true" loading="lazy" decoding="async" />
      ) : null}
      <div className="wrapped__player-head">
        <span className="wrapped__place mono">#{place}</span>
        {player ? <Avatar player={player} version={version} size={lead ? 52 : podium ? 42 : 36} className="wrapped__avatar" /> : null}
        <h3 className="wrapped__who">
          <strong translate="no">{name}</strong>
          {mainRole ? <small>{mainRole.label} · {mainRole.share}%</small> : null}
        </h3>
        <span className="wrapped__time">
          <small className="wrapped__time-label">Tiempo jugado</small>
          <b className="mono">{formatHours(entry.durationSeconds)}<small> h</small></b>
        </span>
      </div>
      <span className="wrapped__volume" aria-hidden="true"><i style={{ width: `${share}%` }} /></span>
      <dl className="wrapped__player-stats">
        <div>
          <dt>Partidas</dt>
          <dd className="mono">{formatCount(entry.games)}</dd>
        </div>
        <div>
          <dt>Winrate</dt>
          <dd className={`mono tone-${winRateLabel}`}>{formatWinRate(entry.wins, entry.games)}</dd>
        </div>
        <div>
          <dt>KDA</dt>
          <dd className="mono">{kdaRatio(entry.kills, entry.deaths, entry.assists)}</dd>
        </div>
      </dl>
      <ChampionSet entry={entry} version={version} />
    </article>
  );
}

/** The 2026 year in review: a cover, the year's two meta panels and the roster by time played. */
export function Wrapped({ wrapped, standings, version }: {
  wrapped: Wrapped2026;
  standings: readonly PlayerSnapshot[];
  version: string;
}) {
  const { totals, time } = wrapped;
  const topChampions = wrapped.topChampions.map((champion) => championView(champion));
  const coverChampion = topChampions[0];
  const roster = new Map(standings.map((player) => [player.id, player]));
  const maxDurationSeconds = Math.max(0, ...wrapped.players.map((entry) => entry.durationSeconds));
  const peakMonth = time.peakMonth ? MONTHS[time.peakMonth.month - 1] ?? "—" : "—";
  const peakWeekday = time.peakWeekday ? WEEKDAYS[time.peakWeekday.weekday] ?? "—" : "—";
  const peakHour = time.peakHour ? `${String(time.peakHour.hour).padStart(2, "0")}:00` : "—";

  return (
    <section id="wrapped" className="wrapped shell" aria-labelledby="wrapped-title">
      <div className="section-head">
        <h2 id="wrapped-title">Wrapped 2026</h2>
        <span>El año del 20Q Challenge · Solo/Duo LAS</span>
      </div>
      <div className="board wrapped__board">
        <div className="wrapped__hero">
          {coverChampion ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img className="wrapped__hero-art" src={championSplashUrl(coverChampion.id)} alt="" aria-hidden="true" decoding="async" />
          ) : null}
          <div className="wrapped__hero-lead">
            <p className="wrapped__kicker"><span className="mono">2026</span> El año en cifras</p>
            <dl className="wrapped__hero-stats">
              <div>
                <dt>Tiempo de juego</dt>
                <dd className="mono">{formatHours(totals.durationSeconds)}<small> h</small></dd>
              </div>
              <div>
                <dt>Partidas</dt>
                <dd className="mono">{formatCount(totals.games)}</dd>
              </div>
            </dl>
            <p className="wrapped__combat">
              <span>KDA del grupo <b className="mono">{kdaRatio(totals.kills, totals.deaths, totals.assists)}</b></span>
              <span className="wrapped__combat-sep" aria-hidden="true">·</span>
              <span>K / D / A <b className="mono">{formatCount(totals.kills)} / {formatCount(totals.deaths)} / {formatCount(totals.assists)}</b></span>
            </p>
          </div>
          <section className="wrapped__rhythm" aria-label="Ritmo del año">
            <div className="section-label"><span>Ritmo del año</span></div>
            <dl className="wrapped__rhythm-grid">
              <div>
                <dt>Mes más intenso</dt>
                <dd>
                  {peakMonth}
                  {time.peakMonth ? <small className="mono"> · {formatCount(time.peakMonth.games)} p</small> : null}
                </dd>
              </div>
              <div>
                <dt>Día más jugado</dt>
                <dd>
                  {peakWeekday}
                  {time.peakWeekday ? <small className="mono"> · {formatCount(time.peakWeekday.games)} p</small> : null}
                </dd>
              </div>
              <div>
                <dt>Hora pico</dt>
                <dd>
                  <span className="mono">{peakHour}</span>
                  {time.peakHour ? <small className="mono"> · {formatCount(time.peakHour.games)} p</small> : null}
                </dd>
              </div>
              <div>
                <dt>Partida más larga</dt>
                <dd className="mono">{formatLongDuration(totals.longestDurationSeconds)}</dd>
              </div>
            </dl>
          </section>
        </div>

        <div className="wrapped__meta">
          <section className="wrapped__panel" aria-label="Campeones del año">
            <div className="section-label">
              <span>Campeones más jugados</span>
              <span>Por partidas</span>
            </div>
            <ChampionBars champions={topChampions} version={version} label="Campeones más jugados de 2026" />
          </section>
          <section className="wrapped__panel" aria-label="Roles del año">
            <div className="section-label">
              <span>Roles</span>
              <span>Por partidas</span>
            </div>
            <RoleBarList roleCounts={wrapped.roles} label="Roles jugados en 2026" />
          </section>
        </div>

        <section className="wrapped__players" aria-label="Jugadores en 2026">
          <div className="section-label">
            <span>Jugadores</span>
            <span>Por tiempo jugado</span>
          </div>
          <div className="wrapped__grid">
            {wrapped.players.map((entry, index) => (
              <WrappedPlayerCard
                key={entry.playerId}
                entry={entry}
                player={roster.get(entry.playerId)}
                version={version}
                place={index + 1}
                maxDurationSeconds={maxDurationSeconds}
              />
            ))}
          </div>
        </section>
      </div>
    </section>
  );
}

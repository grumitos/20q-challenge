import * as Dialog from "@radix-ui/react-dialog";
import type { PlayerSnapshot, Wrapped2026, WrappedChampion, WrappedPlayer } from "../../lib/leaderboard";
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

export const WRAPPED_TITLE = "Wrapped 2026";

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

function formatAverageDuration(seconds: number, games: number) {
  return games > 0 ? formatLongDuration(seconds / games) : "—";
}

function formatWinRate(wins: number, games: number) {
  return games > 0 ? `${((wins / games) * 100).toFixed(1)}%` : "—";
}

/** Kills / deaths / assists per game, the same figure the profile card shows. */
function formatPerGame(entry: Pick<WrappedPlayer, "games" | "kills" | "deaths" | "assists">) {
  if (entry.games <= 0) return "—";
  const per = (value: number) => (value / entry.games).toFixed(1);
  return `${per(entry.kills)} / ${per(entry.deaths)} / ${per(entry.assists)}`;
}

function ChampionChip({ champion, version, label, tone }: {
  champion: WrappedChampion;
  version: string;
  label: string;
  tone?: "worst";
}) {
  const name = championDisplayName({ id: champion.id, name: champion.name });
  const winRate = Math.round((champion.wins / Math.max(1, champion.games)) * 100);
  return (
    <span className={`wrapped__champ${tone ? ` is-${tone}` : ""}`}>
      <span className="portrait" style={{ width: 24, height: 24 }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={championIconUrl(version, champion.id)} alt="" width={24} height={24} loading="lazy" decoding="async" />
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

/** The year's favourite, best and worst champions, folded into one chip when they repeat. */
function ChampionSet({ entry, version }: { entry: WrappedPlayer; version: string }) {
  const { mostPlayed, best, worst } = entry;
  if (!mostPlayed && !best && !worst) return null;
  const mostIsBest = mostPlayed !== null && best !== null && mostPlayed.id === best.id;
  const mostIsWorst = mostPlayed !== null && worst !== null && mostPlayed.id === worst.id;
  return (
    <div className="wrapped__champs">
      {mostIsBest ? (
        <ChampionChip champion={mostPlayed} version={version} label="Más jugado y mejor" />
      ) : mostIsWorst ? (
        <ChampionChip champion={mostPlayed} version={version} label="Más jugado y peor" tone="worst" />
      ) : mostPlayed ? (
        <ChampionChip champion={mostPlayed} version={version} label="Más jugado" />
      ) : null}
      {best && !mostIsBest ? <ChampionChip champion={best} version={version} label="Mejor campeón" /> : null}
      {worst && !mostIsWorst ? <ChampionChip champion={worst} version={version} label="Peor campeón" tone="worst" /> : null}
    </div>
  );
}

function WrappedPlayerCard({ entry, player, version, place, maxDurationSeconds }: {
  entry: WrappedPlayer;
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
  const splash = lead || podium ? entry.mostPlayed?.id ?? entry.best?.id ?? entry.worst?.id ?? null : null;
  const className = `wrapped__player${lead ? " is-lead" : podium ? ` is-podium place-${place}` : ""}`;
  return (
    <article className={className}>
      {splash ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img className="wrapped__player-art" src={championSplashUrl(splash)} alt="" aria-hidden="true" loading="lazy" decoding="async" />
      ) : null}
      <div className="wrapped__player-head">
        <span className="wrapped__place mono">#{place}</span>
        {player ? <Avatar player={player} version={version} size={lead ? 42 : podium ? 40 : 34} className="wrapped__avatar" /> : null}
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
      <dl className="wrapped__details">
        <div>
          <dt>K/D/A por partida</dt>
          <dd className="mono">{formatPerGame(entry)}</dd>
        </div>
        <div>
          <dt>Dur. media</dt>
          <dd className="mono">{formatAverageDuration(entry.durationSeconds, entry.games)}</dd>
        </div>
        <div>
          <dt>Mejor racha</dt>
          <dd className="mono">{entry.bestWinStreak}V</dd>
        </div>
        <div>
          <dt>Mejor partida</dt>
          <dd className="mono">{formatCount(entry.bestKills)} kills</dd>
        </div>
      </dl>
      <p className="wrapped__feats">
        <span><b className="mono">{formatCount(entry.cleanGames)}</b> sin morir</span>
        <span><b className="mono">{formatCount(entry.tenKillGames)}</b> con 10+ kills</span>
        <span><b className="mono">{formatCount(entry.championPool)}</b> campeones</span>
      </p>
      <ChampionSet entry={entry} version={version} />
    </article>
  );
}

/**
 * The 2026 year in review as its own full-screen view behind the door, like
 * Los Juegos de Gaspi: a sticky bar to leave, then the cover, the year's two
 * meta panels and the roster by time played.
 */
export function WrappedDialog({ open, wrapped, standings, version, onOpenChange }: {
  open: boolean;
  wrapped: Wrapped2026;
  standings: readonly PlayerSnapshot[];
  version: string;
  onOpenChange: (open: boolean) => void;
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
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="wrapped-overlay" />
        <Dialog.Content
          className="wrapped-dialog"
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            document.querySelector<HTMLElement>(".topbar .gaspi-button")?.focus();
          }}
        >
          <header className="wrapped__bar">
            <div className="wrapped__bar-inner shell">
              <span className="wrapped__bar-mark mono" aria-hidden="true">W</span>
              <Dialog.Title className="wrapped__title">Wrapped 2026</Dialog.Title>
              <span className="wrapped__bar-meta">20Q Challenge · Solo/Duo LAS</span>
              <Dialog.Close className="wrapped__close">
                Volver al ranking <kbd aria-hidden="true">Esc</kbd>
              </Dialog.Close>
            </div>
          </header>
          <div className="wrapped__content shell">
            <section className="board wrapped__board" aria-label="Resumen del año 2026">
              <div className="wrapped__hero">
                {coverChampion ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img className="wrapped__hero-art" src={championSplashUrl(coverChampion.id)} alt="" aria-hidden="true" decoding="async" />
                ) : null}
                <div className="wrapped__hero-lead">
                  <p className="wrapped__kicker">El año en cifras</p>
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
                    <span className="wrapped__combat-sep" aria-hidden="true">·</span>
                    <span>Duración media <b className="mono">{formatAverageDuration(totals.durationSeconds, totals.games)}</b></span>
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
            </section>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
